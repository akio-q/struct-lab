import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiHealthCheck } from "@/components/students/api-health-check"
import { networkError } from "@/lib/api/errors"

const getHealthMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/api/students", () => ({
  getHealth: getHealthMock,
}))

const API_URL = "https://api.example.com"
const HEALTHY = { status: "ok", service: "struct-lab-backend" } as const

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = API_URL
  getHealthMock.mockReset()
})

afterEach(() => {
  delete process.env.NEXT_PUBLIC_API_BASE_URL
})

describe("ApiHealthCheck", () => {
  it("does not request health on mount", () => {
    render(<ApiHealthCheck />)

    expect(screen.getByRole("button", { name: "Check API status" })).toBeEnabled()
    expect(
      screen.getByText("Not checked. Registration does not require a health check."),
    ).toBeVisible()
    expect(getHealthMock).not.toHaveBeenCalled()
  })

  it("performs one request per explicit press", async () => {
    getHealthMock.mockResolvedValue(HEALTHY)
    render(<ApiHealthCheck />)

    fireEvent.click(screen.getByRole("button", { name: "Check API status" }))

    expect(await screen.findByText("The API is reachable.")).toBeVisible()
    expect(getHealthMock).toHaveBeenCalledTimes(1)
    expect(getHealthMock).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) })

    fireEvent.click(screen.getByRole("button", { name: "Check API status" }))

    await waitFor(() => expect(getHealthMock).toHaveBeenCalledTimes(2))
  })

  it("reports a failed check without disabling registration", async () => {
    getHealthMock.mockRejectedValue(networkError())
    render(<ApiHealthCheck />)

    fireEvent.click(screen.getByRole("button", { name: "Check API status" }))

    expect(
      await screen.findByText("The health check failed. Registration may still work."),
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Check API status" })).toBeEnabled()
    expect(getHealthMock).toHaveBeenCalledTimes(1)
  })

  it("only sends one request for a rapid double press", async () => {
    const request = deferred<typeof HEALTHY>()
    getHealthMock.mockReturnValue(request.promise)
    render(<ApiHealthCheck />)

    const button = screen.getByRole("button", { name: "Check API status" })

    fireEvent.click(button)
    fireEvent.click(button)

    expect(getHealthMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled()

    await act(async () => {
      request.resolve(HEALTHY)
    })
  })

  it("aborts an in-flight check when unmounted", async () => {
    const request = deferred<typeof HEALTHY>()
    getHealthMock.mockReturnValue(request.promise)
    const { unmount } = render(<ApiHealthCheck />)

    fireEvent.click(screen.getByRole("button", { name: "Check API status" }))

    const options = getHealthMock.mock.calls[0][0] as { signal: AbortSignal }

    expect(options.signal.aborted).toBe(false)

    unmount()

    expect(options.signal.aborted).toBe(true)

    await act(async () => {
      request.resolve(HEALTHY)
    })
  })

  it("shows an unavailable state without a button when the API is not configured", () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL
    render(<ApiHealthCheck />)

    expect(
      screen.getByText(
        "API status is unavailable because the API is not configured for this deployment.",
      ),
    ).toBeVisible()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(getHealthMock).not.toHaveBeenCalled()
  })
})
