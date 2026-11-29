import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createStudent, getHealth, listStudents } from "@/lib/api/students"
import type { ListStudentsResponse, Student } from "@/lib/api/types"

const BASE_URL = "https://api.example.com"
const ACCESS_TOKEN = "teacher-access-token"

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const fetchMock = vi.fn<FetchMock>()

const STUDENT: Student = {
  studentId: "3f1d2c9b-7a44-4e1c-9f2a-0d2c8e5b1a77",
  fullName: "Іван Петренко",
  group: "ІП-21",
  createdAt: "2026-11-11T18:00:00.000Z",
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function requestedUrl(index = 0): URL {
  const call = fetchMock.mock.calls[index]

  if (call === undefined) {
    throw new Error("fetch was not called")
  }

  return new URL(String(call[0]))
}

function requestHeaders(index = 0): Record<string, string> {
  const call = fetchMock.mock.calls[index]

  if (call === undefined) {
    throw new Error("fetch was not called")
  }

  return (call[1]?.headers ?? {}) as Record<string, string>
}

function requestInit(index = 0): RequestInit {
  const call = fetchMock.mock.calls[index]

  if (call === undefined) {
    throw new Error("fetch was not called")
  }

  return call[1] ?? {}
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = BASE_URL
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  delete process.env.NEXT_PUBLIC_API_BASE_URL
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("getHealth", () => {
  it("calls GET /health and returns the documented body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok", service: "struct-lab-backend" }))

    await expect(getHealth()).resolves.toEqual({
      status: "ok",
      service: "struct-lab-backend",
    })

    expect(requestedUrl().pathname).toBe("/health")
    expect(requestInit().method).toBe("GET")
    expect(requestHeaders().Authorization).toBeUndefined()
  })

  it("rejects a response that does not match the health contract", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }))

    await expect(getHealth()).rejects.toMatchObject({ kind: "invalid-response" })
  })

  it("rejects an unexpected health status", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "degraded", service: "struct-lab-backend" }))

    await expect(getHealth()).rejects.toMatchObject({ kind: "invalid-response" })
  })
})

describe("createStudent", () => {
  it("posts only fullName and group and returns the created student", async () => {
    fetchMock.mockResolvedValue(jsonResponse(STUDENT, 201))

    await expect(
      createStudent({ fullName: STUDENT.fullName, group: STUDENT.group }),
    ).resolves.toEqual(STUDENT)

    expect(requestedUrl().pathname).toBe("/students")
    expect(requestInit().method).toBe("POST")
    expect(requestInit().body).toBe(
      JSON.stringify({ fullName: STUDENT.fullName, group: STUDENT.group }),
    )
    expect(requestHeaders()["Content-Type"]).toBe("application/json")
    expect(requestHeaders().Authorization).toBeUndefined()
  })

  it("rejects a created student with a missing field", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { studentId: STUDENT.studentId, fullName: STUDENT.fullName, group: "ІП-21" },
        201,
      ),
    )

    await expect(
      createStudent({ fullName: STUDENT.fullName, group: STUDENT.group }),
    ).rejects.toMatchObject({ kind: "invalid-response" })
  })

  it("never retries a failed registration", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Internal server error" }, 500))

    await createStudent({ fullName: STUDENT.fullName, group: STUDENT.group }).catch(() => undefined)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("never retries a timed out registration", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"))
          })
        }),
    )

    const request = createStudent(
      { fullName: STUDENT.fullName, group: STUDENT.group },
      { timeoutMs: 250 },
    )
    const outcome = expect(request).rejects.toMatchObject({ kind: "timeout" })

    await vi.advanceTimersByTimeAsync(250)
    await outcome
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("listStudents", () => {
  it("sends the access token and no query by default", async () => {
    const page: ListStudentsResponse = { items: [STUDENT], nextCursor: null }
    fetchMock.mockResolvedValue(jsonResponse(page))

    await expect(listStudents(ACCESS_TOKEN)).resolves.toEqual(page)

    const url = requestedUrl()

    expect(url.pathname).toBe("/admin/students")
    expect(url.search).toBe("")
    expect(requestHeaders().Authorization).toBe(`Bearer ${ACCESS_TOKEN}`)
  })

  it("sends a validated limit", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))

    await listStudents(ACCESS_TOKEN, { limit: 50 })

    expect(requestedUrl().searchParams.get("limit")).toBe("50")
  })

  it("preserves the opaque cursor byte for byte", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))
    const cursor = "eyJzdHVkZW50SWQiOiIifQ-_+/= &x"

    await listStudents(ACCESS_TOKEN, { limit: 100, cursor })

    const url = requestedUrl()

    expect(url.searchParams.get("cursor")).toBe(cursor)
    expect(url.searchParams.get("limit")).toBe("100")
  })

  it("omits the cursor when it is not provided", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))

    await listStudents(ACCESS_TOKEN)

    expect(requestedUrl().searchParams.has("cursor")).toBe(false)
  })

  it("returns nextCursor unchanged for the next page", async () => {
    const nextCursor = "abc.def-_/+"
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor }))

    const page = await listStudents(ACCESS_TOKEN)

    expect(page.nextCursor).toBe(nextCursor)
  })

  it("accepts an empty page with a non-null cursor", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: "next" }))

    await expect(listStudents(ACCESS_TOKEN)).resolves.toEqual({ items: [], nextCursor: "next" })
  })

  it("rejects malformed listing shapes", async () => {
    const responses = [
      { items: "nope", nextCursor: null },
      { items: [{ studentId: "1" }], nextCursor: null },
      { items: [], nextCursor: 42 },
      { items: [] },
    ]

    for (const body of responses) {
      fetchMock.mockResolvedValueOnce(jsonResponse(body))
      await expect(listStudents(ACCESS_TOKEN)).rejects.toMatchObject({
        kind: "invalid-response",
      })
    }
  })

  it("preserves the HTTP status for authorization failures", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Forbidden" }, 403))

    const error = await listStudents(ACCESS_TOKEN).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ kind: "http", status: 403, serverMessage: "Forbidden" })
  })

  it("never leaks the access token through errors", async () => {
    fetchMock.mockResolvedValue(
      new Response(`Unauthorized: ${ACCESS_TOKEN}`, {
        status: 401,
        headers: { "content-type": "text/plain" },
      }),
    )

    const error = await listStudents(ACCESS_TOKEN).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ kind: "http", status: 401, serverMessage: null })
    expect(JSON.stringify(error)).not.toContain(ACCESS_TOKEN)
  })

  it("rejects an invalid limit before sending a request", async () => {
    for (const limit of [0, 101, 1.5]) {
      await expect(listStudents(ACCESS_TOKEN, { limit })).rejects.toMatchObject({
        kind: "validation",
      })
    }

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects a blank access token before sending a request", async () => {
    for (const token of ["", "   "]) {
      await expect(listStudents(token)).rejects.toMatchObject({ kind: "validation" })
    }

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
