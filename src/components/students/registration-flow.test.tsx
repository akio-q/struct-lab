import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RegistrationForm } from "@/components/students/registration-form"
import { DEFAULT_TIMEOUT_MS } from "@/lib/api/client"
import type { Student } from "@/lib/api/types"

// Exercise the real P5-02 client and response validation; mock only fetch.
const BASE_URL = "http://localhost:3000"
const fetchMock = vi.fn<typeof fetch>()
const STUDENT: Student = {
  studentId: "3f1d2c9b-7a44-4e1c-9f2a-0d2c8e5b1a77",
  fullName: "Server-confirmed name",
  group: "Server-confirmed group",
  createdAt: "2026-11-11T18:00:00.000Z",
}

function response(body: unknown, status = 201) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function fillForm(fullName = "  Іван Петренко  ", group = "  ІП-21  ") {
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: fullName } })
  fireEvent.change(screen.getByLabelText("Group"), { target: { value: group } })
}

async function submit() {
  await act(async () => {
    fireEvent.submit(screen.getByRole("form", { name: "Registration details" }))
  })
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BASE_URL)
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe("registration through the typed API client", () => {
  it("sends one public JSON request and shows the actual server values", async () => {
    fetchMock.mockResolvedValue(response(STUDENT))
    render(<RegistrationForm />)
    expect(fetchMock).not.toHaveBeenCalled()
    fillForm()
    await submit()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      `${BASE_URL}/students`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ fullName: "Іван Петренко", group: "ІП-21" }),
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        signal: expect.any(AbortSignal),
      }),
    )
    expect(screen.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    expect(screen.getByText(STUDENT.group)).toBeVisible()
    expect(screen.getByText(STUDENT.studentId)).toBeVisible()
    expect(document.querySelector("time")).toHaveAttribute("datetime", STUDENT.createdAt)
    expect(screen.queryByText("Іван Петренко")).not.toBeInTheDocument()
  })

  it.each([
    ["empty", "", ""],
    ["whitespace", "   ", "   "],
    ["long name", "a".repeat(201), "G1"],
    ["long group", "Ada", "b".repeat(51)],
    ["large JSON", "名".repeat(4096), "G1"],
    ["invisible-only fullName", "\u200D", "G1"],
    ["bidi-controlled group", "Sample Student", "G\u202E1"],
  ])("never fetches for invalid input: %s", async (_label, fullName, group) => {
    render(<RegistrationForm />)
    fillForm(fullName, group)
    await submit()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()
  })

  it.each([429, 500, 502, 503, 504])("never retries an ambiguous HTTP %s", async (status) => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(new Response("private-gateway-detail", { status }))
    render(<RegistrationForm />)
    fillForm()
    await submit()

    expect(screen.getByText("Registration may have completed")).toBeVisible()
    expect(screen.getByRole("button", { name: "Register student" })).toBeDisabled()
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(document.body).not.toHaveTextContent("private-gateway-detail")
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("handles the real client timeout without retrying", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      (_input, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("private-transport-detail", "AbortError"))
          })
        }),
    )
    render(<RegistrationForm />)
    fillForm()
    await submit()

    expect(screen.getByRole("button", { name: "Registering…" })).toBeDisabled()
    expect(screen.getByLabelText("Full name")).toHaveAttribute("readonly")
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS)
    })

    expect(screen.getByText("Registration may have completed")).toBeVisible()
    expect(screen.getByLabelText("Full name")).toHaveValue("  Іван Петренко  ")
    expect(document.body).not.toHaveTextContent("private-transport-detail")
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("handles a network failure without exposing its cause or retrying", async () => {
    vi.useFakeTimers()
    fetchMock.mockRejectedValue(new TypeError("private-network-detail"))
    render(<RegistrationForm />)
    fillForm()
    await submit()

    expect(screen.getByText("Registration may have completed")).toBeVisible()
    expect(document.body).not.toHaveTextContent("private-network-detail")
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["missing field", JSON.stringify({ fullName: "Ada", group: "G1" })],
    ["wrong field type", JSON.stringify({ ...STUDENT, studentId: 42 })],
    ["non-JSON", "private-invalid-response"],
    ["empty body", ""],
  ])("treats an invalid 201 as ambiguous: %s", async (_label, body) => {
    fetchMock.mockResolvedValue(new Response(body, { status: 201 }))
    render(<RegistrationForm />)
    fillForm()
    await submit()

    expect(screen.getByText("Registration could not be confirmed")).toBeVisible()
    expect(screen.getByText(/may have succeeded/)).toBeVisible()
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(
      screen.queryByRole("heading", { name: "Registration confirmed" }),
    ).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent("private-invalid-response")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(["", "not a URL"])("does not fetch when configuration is unavailable: %s", (value) => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", value)
    render(<RegistrationForm />)
    expect(screen.getByText("Registration unavailable")).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a failed one-shot health check never blocks registration", async () => {
    fetchMock
      .mockResolvedValueOnce(response({ error: "Internal server error" }, 503))
      .mockResolvedValueOnce(response(STUDENT))
    render(<RegistrationForm />)
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Check API status" }))
    })
    expect(screen.getByText("The health check failed. Registration may still work.")).toBeVisible()
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${BASE_URL}/health`,
      expect.objectContaining({
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    )
    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()

    fillForm()
    await submit()
    expect(screen.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("aborts on unmount and ignores a stale response after a new form mounts", async () => {
    let resolveOld!: (value: Response) => void
    const oldRequest = new Promise<Response>((resolve) => {
      resolveOld = resolve
    })
    fetchMock.mockReturnValueOnce(oldRequest).mockResolvedValueOnce(response(STUDENT))
    const firstForm = render(<RegistrationForm />)
    fillForm()
    await submit()
    const signal = fetchMock.mock.calls[0][1]?.signal
    expect(signal?.aborted).toBe(false)
    firstForm.unmount()
    expect(signal?.aborted).toBe(true)

    render(<RegistrationForm />)
    fillForm()
    await submit()
    await act(async () => {
      resolveOld(response({ ...STUDENT, studentId: "stale-receipt" }))
    })

    expect(screen.getByText(STUDENT.studentId)).toBeVisible()
    expect(screen.queryByText("stale-receipt")).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
