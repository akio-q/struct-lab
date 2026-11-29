import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_TIMEOUT_MS, apiRequest } from "@/lib/api/client"

const BASE_URL = "https://api.example.com"

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const fetchMock = vi.fn<FetchMock>()

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function textResponse(body: string, status = 500, contentType = "text/html"): Response {
  return new Response(body, { status, headers: { "content-type": contentType } })
}

function firstRequest() {
  const call = fetchMock.mock.calls[0]

  if (call === undefined) {
    throw new Error("fetch was not called")
  }

  return {
    url: String(call[0]),
    init: call[1] ?? {},
    headers: (call[1]?.headers ?? {}) as Record<string, string>,
  }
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

describe("request construction", () => {
  it("builds the URL from the configured base URL and path", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200 })

    expect(firstRequest().url).toBe("https://api.example.com/health")
  })

  it("normalizes a trailing slash in the configured base URL", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = `${BASE_URL}/`
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200 })

    expect(firstRequest().url).toBe("https://api.example.com/health")
  })

  it("appends query parameters in insertion order", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))

    await apiRequest("/admin/students", {
      expectedStatus: 200,
      query: new URLSearchParams({ limit: "2", cursor: "abc" }),
    })

    expect(firstRequest().url).toBe("https://api.example.com/admin/students?limit=2&cursor=abc")
  })

  it("omits the query string when no parameters are present", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200, query: new URLSearchParams() })

    expect(firstRequest().url).toBe("https://api.example.com/health")
  })

  it("sends public GET requests without Content-Type or Authorization", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200 })

    const { init, headers } = firstRequest()

    expect(init.method).toBe("GET")
    expect(init.body).toBeUndefined()
    expect(headers.Accept).toBe("application/json")
    expect(headers["Content-Type"]).toBeUndefined()
    expect(headers.Authorization).toBeUndefined()
  })

  it("sends POST bodies as JSON with Content-Type", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: "1" }, 201))
    const body = { fullName: "Іван Петренко", group: "ІП-21" }

    await apiRequest("/students", { method: "POST", body, expectedStatus: 201 })

    const { init, headers } = firstRequest()

    expect(init.method).toBe("POST")
    expect(init.body).toBe(JSON.stringify(body))
    expect(headers["Content-Type"]).toBe("application/json")
    expect(headers.Authorization).toBeUndefined()
  })

  it("adds a Bearer token only when one is provided", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }))

    await apiRequest("/admin/students", { expectedStatus: 200, accessToken: "teacher-token" })

    expect(firstRequest().headers.Authorization).toBe("Bearer teacher-token")
  })

  it("never caches API responses", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200 })

    expect(firstRequest().init.cache).toBe("no-store")
  })
})

describe("response handling", () => {
  it("returns the parsed JSON body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok", service: "struct-lab-backend" }))

    await expect(apiRequest("/health", { expectedStatus: 200 })).resolves.toEqual({
      status: "ok",
      service: "struct-lab-backend",
    })
  })

  it("rejects an empty success body", async () => {
    fetchMock.mockResolvedValue(textResponse("", 200, "application/json"))

    await expect(apiRequest("/health", { expectedStatus: 200 })).rejects.toMatchObject({
      kind: "invalid-response",
      status: null,
    })
  })

  it("rejects a success body that is not valid JSON", async () => {
    fetchMock.mockResolvedValue(textResponse("<html>gateway</html>", 200))

    await expect(apiRequest("/health", { expectedStatus: 200 })).rejects.toMatchObject({
      kind: "invalid-response",
    })
  })

  it("rejects JSON that is not an object", async () => {
    fetchMock.mockResolvedValue(jsonResponse([1, 2, 3]))

    await expect(apiRequest("/health", { expectedStatus: 200 })).rejects.toMatchObject({
      kind: "invalid-response",
    })
  })
})

describe("status-aware errors", () => {
  it("maps documented HTTP statuses to normalized errors", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "fullName must be a non-empty string" }, 400))

    const error = await apiRequest("/students", {
      method: "POST",
      body: {},
      expectedStatus: 201,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      kind: "http",
      status: 400,
      serverMessage: "fullName must be a non-empty string",
    })
  })

  it("does not expose raw gateway bodies", async () => {
    const gatewayBody = "<html><body>Internal error for secret-token</body></html>"
    fetchMock.mockResolvedValue(textResponse(gatewayBody, 500))

    const error = await apiRequest("/health", { expectedStatus: 200 }).catch(
      (caught: unknown) => caught,
    )

    expect(error).toMatchObject({
      kind: "http",
      status: 500,
      serverMessage: null,
      message: "The service is temporarily unavailable.",
    })
    expect(JSON.stringify(error)).not.toContain("secret-token")
    expect(JSON.stringify(error)).not.toContain("<html>")
  })

  it("keeps a known status when the error body cannot be read", async () => {
    const response = {
      status: 502,
      text: () => Promise.reject(new Error("stream failed")),
    } as unknown as Response

    fetchMock.mockResolvedValue(response)

    await expect(apiRequest("/health", { expectedStatus: 200 })).rejects.toMatchObject({
      kind: "http",
      status: 502,
      serverMessage: null,
    })
  })

  it("never leaks the access token through errors", async () => {
    const token = "super-secret-access-token"
    fetchMock.mockResolvedValue(textResponse(`Unauthorized: ${token}`, 401, "text/plain"))

    const error = await apiRequest("/admin/students", {
      expectedStatus: 200,
      accessToken: token,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ kind: "http", status: 401 })
    expect(String(error)).not.toContain(token)
    expect(JSON.stringify(error)).not.toContain(token)
  })
})

describe("A-05 Retry-After metadata", () => {
  const receipt = Date.UTC(2026, 10, 29, 12)
  const request = () =>
    apiRequest("/admin/students", { expectedStatus: 200, accessToken: "fixture" })

  it.each([
    ["0", 0],
    ["0000012", 12000],
    ["9007199254740", 9007199254740000],
    ["9007199254741", "beyond-range"],
    ["9".repeat(100), "beyond-range"],
    ["Sun, 29 Nov 2026 12:00:05 GMT", 5000],
    ["Sunday, 29-Nov-26 12:00:05 GMT", 5000],
    ["Sun Nov 29 12:00:05 2026", 5000],
    ["Sun Nov  6 08:49:37 1994", 0],
    ["Sunday, 06-Nov-94 08:49:37 GMT", 0],
  ] as const)("normalizes %s without retaining the wire value", async (raw, expected) => {
    vi.useFakeTimers({ now: receipt })
    fetchMock.mockResolvedValue(
      new Response("untrusted body", { status: 429, headers: { "Retry-After": raw } }),
    )
    await expect(request()).rejects.toMatchObject({
      kind: "http",
      status: 429,
      retryAfterMs: expected,
      serverMessage: null,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    null,
    "",
    "-1",
    "+1",
    "1.2",
    "1e5",
    "1, 2",
    "2026-11-29",
    "Sun, 31 Feb 2026 12:00:00 GMT",
    "Sat, 29 Nov 2026 12:00:05 GMT",
    "Sun, 29 Nov 2026 24:00:00 GMT",
    "Sun, 29 Nov 2026 12:00:05 GMT, 1",
  ])("omits absent or invalid hint %s", async (raw) => {
    fetchMock.mockResolvedValue(
      new Response("", { status: 503, headers: raw === null ? {} : { "Retry-After": raw } }),
    )
    const error = await request().catch((caught: unknown) => caught)
    expect(error).toMatchObject({ kind: "http", status: 503 })
    expect(error).not.toHaveProperty("retryAfterMs")
  })

  it("samples the date at receipt, before error body consumption changes the clock", async () => {
    vi.useFakeTimers({ now: receipt })
    const response = new Response(null, {
      status: 599,
      headers: { "Retry-After": "Sun, 29 Nov 2026 12:00:05 GMT" },
    })
    vi.spyOn(response, "text").mockImplementation(async () => {
      vi.setSystemTime(receipt + 10_000)
      throw new Error("unreadable body")
    })
    fetchMock.mockResolvedValue(response)
    await expect(request()).rejects.toMatchObject({ kind: "http", status: 599, retryAfterMs: 5000 })
  })

  it("reads only the retry hint and preserves status if header access throws", async () => {
    const response = textResponse("", 500)
    const get = vi.spyOn(response.headers, "get").mockImplementation(() => {
      throw new Error("unreadable header")
    })
    fetchMock.mockResolvedValue(response)
    const error = await request().catch((caught: unknown) => caught)
    expect(error).toMatchObject({ kind: "http", status: 500 })
    expect(error).not.toHaveProperty("retryAfterMs")
    expect(get.mock.calls.map(([name]) => name.toLowerCase())).toEqual(["retry-after"])
  })

  it.each([
    ["/students", "POST", 429],
    ["/health", "GET", 503],
    ["/admin/students", "POST", 500],
    ["/admin/students", "GET", 400],
    ["/admin/students", "GET", 401],
    ["/admin/students", "GET", 403],
  ] as const)("does not inspect headers or retry %s %s %i", async (path, method, status) => {
    const response = new Response("", { status, headers: { "Retry-After": "90" } })
    const get = vi.spyOn(response.headers, "get")
    fetchMock.mockResolvedValue(response)
    const error = await apiRequest(path, {
      method,
      expectedStatus: 200,
      accessToken: path === "/admin/students" ? "fixture" : undefined,
    }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ kind: "http", status })
    expect(error).not.toHaveProperty("retryAfterMs")
    expect(get).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("transport failures", () => {
  it("normalizes network failures", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    const error = await apiRequest("/health", { expectedStatus: 200 }).catch(
      (caught: unknown) => caught,
    )

    expect(error).toMatchObject({ kind: "network", status: null })
    expect(error).not.toHaveProperty("cause")
  })

  it("times out when no response arrives", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"))
          })
        }),
    )

    const request = apiRequest("/health", { expectedStatus: 200, timeoutMs: 500 })
    const outcome = expect(request).rejects.toMatchObject({ kind: "timeout", status: null })

    await vi.advanceTimersByTimeAsync(500)
    await outcome
  })

  it("applies the timeout to response body consumption", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation((_input, init) => {
      const response = {
        status: 200,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"))
            })
          }),
      } as unknown as Response

      return Promise.resolve(response)
    })

    const request = apiRequest("/health", { expectedStatus: 200, timeoutMs: 500 })
    const outcome = expect(request).rejects.toMatchObject({ kind: "timeout", status: null })

    await vi.advanceTimersByTimeAsync(500)
    await outcome
  })

  it("reports caller cancellation before the request starts", async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      apiRequest("/health", { expectedStatus: 200, signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "aborted", status: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reports caller cancellation during the request", async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"))
          })
        }),
    )

    const request = apiRequest("/health", {
      expectedStatus: 200,
      signal: controller.signal,
      timeoutMs: 60_000,
    })

    controller.abort()

    await expect(request).rejects.toMatchObject({ kind: "aborted", status: null })
  })

  it("uses a ten second default timeout", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"))
          })
        }),
    )

    expect(DEFAULT_TIMEOUT_MS).toBe(10_000)

    const request = apiRequest("/health", { expectedStatus: 200 })
    const outcome = expect(request).rejects.toMatchObject({ kind: "timeout" })

    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await outcome
  })
})

describe("cleanup and retry policy", () => {
  it("clears the timeout after the request settles", async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200, timeoutMs: 60_000 })

    expect(vi.getTimerCount()).toBe(0)
  })

  it("removes the caller abort listener after the request settles", async () => {
    const controller = new AbortController()
    const addSpy = vi.spyOn(controller.signal, "addEventListener")
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener")
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiRequest("/health", { expectedStatus: 200, signal: controller.signal })

    expect(addSpy).toHaveBeenCalledTimes(1)
    expect(removeSpy).toHaveBeenCalledTimes(1)
  })

  it("makes exactly one attempt on failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    await apiRequest("/health", { expectedStatus: 200 }).catch(() => undefined)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
