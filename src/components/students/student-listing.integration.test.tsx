import { StrictMode } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { StudentListing } from "@/components/students/student-listing"
import { authFailure } from "@/lib/auth/errors"
import {
  API_ORIGIN,
  controlledPromise,
  flush,
  listingHarness,
  listingWire,
  PAGE,
  STUDENT,
} from "@/test/authenticated-students-support"
import { configureTestCognito, installAuthGuards, jsonResponse } from "@/test/auth-test-support"

const boundary = vi.hoisted(() => ({ getRuntime: vi.fn(), list: vi.fn() }))
vi.mock("@/lib/auth/auth-store", () => ({ getBrowserAuthRuntime: boundary.getRuntime }))
vi.mock("@/lib/api/authenticated-students", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/authenticated-students")>()),
  listAuthenticatedStudents: boundary.list,
}))
vi.mock("@/hooks/use-auth", async () => {
  const { useSyncExternalStore } = await import("react")
  return {
    useAuth: () => {
      const runtime = boundary.getRuntime()
      return {
        snapshot: useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot),
        actions: runtime.actions,
      }
    },
  }
})
vi.mock("amazon-cognito-identity-js", () => {
  throw new Error("Controlled attempts only in this suite")
})

let source: ReturnType<typeof listingHarness>
let wire: ReturnType<typeof listingWire>
let guards: ReturnType<typeof installAuthGuards>
beforeEach(() => {
  vi.useFakeTimers()
  configureTestCognito()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  source = listingHarness()
  wire = listingWire()
  boundary.getRuntime.mockReset().mockReturnValue(source.h.runtime)
  boundary.list.mockReset().mockImplementation(source.list)
})
afterEach(async () => {
  cleanup()
  source.h.runtime.destroy()
  await flush()
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
async function mount() {
  const view = render(
    <StrictMode>
      <StudentListing />
    </StrictMode>,
  )
  await act(flush)
  return view
}
async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }))
    await flush()
  })
}

describe("listing UI with real hook, controller, adapter and runtime (controlled auth/transport)", () => {
  it("activates exactly once in Strict Mode, preserves exact pagination and clears immediately on logout", async () => {
    await source.signIn(900, false)
    wire.reply()
    const view = await mount()
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    view.rerender(
      <StrictMode>
        <StudentListing />
      </StrictMode>,
    )
    expect(boundary.list).toHaveBeenCalledTimes(1)
    wire.reply({ items: [STUDENT], nextCursor: null })
    await click("Load More")
    expect(screen.getAllByText(STUDENT.fullName)).toHaveLength(2)
    expect(boundary.list.mock.calls[1][0].cursor).toBe(PAGE.nextCursor)
    await click("Sign Out")
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.queryByText(/records loaded/)).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Teacher Sign-In" })).toBeVisible()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })
  it("direct anonymous activation sends no protected request", async () => {
    await mount()
    expect(screen.getByRole("link", { name: "Teacher Sign-In" })).toBeVisible()
    expect(boundary.list).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })
  it("a pending incremental response cannot restore the DOM after local logout", async () => {
    await source.signIn()
    wire.reply()
    await mount()
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    await click("Load More")
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    await click("Sign Out")
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    await act(async () => {
      late.resolve(jsonResponse(PAGE))
      await flush()
    })
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })
  it("timer expiry clears loaded records and offers recovery without starting a request", async () => {
    const { attempt } = await source.signIn(90)
    wire.reply()
    await mount()
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    expect(screen.getByText("1 records loaded · Not a total student count")).toBeVisible()
    expect(screen.getByRole("button", { name: "Load More" })).toBeEnabled()

    await act(async () => {
      source.advance(90_000)
      await flush()
    })

    expect(screen.getByRole("status")).toHaveTextContent(
      "Your session has expired. Try renewing it to continue.",
    )
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.queryByText(STUDENT.fullName)).not.toBeInTheDocument()
    expect(screen.queryByText(/records loaded/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry Renewal" })).toBeEnabled()
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(boundary.list).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
  it("403 removes the table without renewal and logout exposes a working fresh-sign-in path", async () => {
    const { attempt } = await source.signIn()
    wire.reply()
    await mount()
    wire.reply({}, 403)
    await click("Load More")
    expect(screen.getByRole("heading", { name: "Access Denied" })).toHaveFocus()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(attempt.refresh).not.toHaveBeenCalled()
    await click("Sign Out")
    expect(source.h.runtime.getSnapshot().status).toBe("unauthenticated")
    expect(screen.getByRole("link", { name: "Teacher Sign-In" })).toHaveAttribute("href", "/login")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })
  it("renewal failure hides records, requires explicit recovery and restarts page one", async () => {
    const { attempt } = await source.signIn()
    wire.reply()
    await mount()
    wire.reply({}, 401)
    await click("Load More")
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    await act(async () => {
      attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
      await flush()
    })
    expect(screen.getByRole("status")).toHaveTextContent(
      "The session could not be renewed. Try again.",
    )
    expect(screen.getByRole("button", { name: "Retry Renewal" })).toBeEnabled()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    await click("Retry Renewal")
    wire.reply({ items: [STUDENT], nextCursor: null })
    await act(async () => {
      source.renew(attempt, 1)
      await flush()
    })
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    expect(boundary.list.mock.calls[2][0]).not.toHaveProperty("cursor")
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    expect(wire.fetch).toHaveBeenCalledTimes(3)
  })
})
