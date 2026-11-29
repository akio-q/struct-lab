import { StrictMode } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useStudentListing } from "@/hooks/use-student-listing"
import type { StudentListingController } from "@/lib/students/listing-controller"
import type { AuthenticatedStudentsResult } from "@/lib/api/authenticated-students"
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
import { installAuthGuards, jsonResponse } from "@/test/auth-test-support"

const observed = vi.hoisted(() => ({
  getRuntime: vi.fn(),
  list: vi.fn(),
  sdkLoad: vi.fn(),
  controllers: [] as StudentListingController[],
}))
vi.mock("@/lib/auth/auth-store", () => ({ getBrowserAuthRuntime: observed.getRuntime }))
vi.mock("@/lib/api/authenticated-students", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/api/authenticated-students")>()
  return { ...original, listAuthenticatedStudents: observed.list }
})
vi.mock("@/lib/students/listing-controller", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/students/listing-controller")>()
  return {
    ...original,
    createStudentListingController: (
      ...args: Parameters<typeof original.createStudentListingController>
    ) => {
      const controller = original.createStudentListingController(...args)
      observed.controllers.push(controller)
      return controller
    },
  }
})
vi.mock("amazon-cognito-identity-js", () => {
  observed.sdkLoad()
  throw new Error("Hook lifecycle tests must not load the SDK")
})

let source: ReturnType<typeof listingHarness>
let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof listingWire>

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  source = listingHarness()
  wire = listingWire()
  observed.controllers = []
  observed.getRuntime.mockReset().mockReturnValue(source.h.runtime)
  observed.list.mockReset().mockImplementation(source.list)
  observed.sdkLoad.mockClear()
})
afterEach(async () => {
  cleanup()
  source.h.runtime.destroy()
  await flush()
  wire.assertComplete()
  expect(observed.sdkLoad).not.toHaveBeenCalled()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const wrapper = ({ children }: { children: React.ReactNode }) => <StrictMode>{children}</StrictMode>

describe("useStudentListing pure render and hydration boundary", () => {
  it("renders a neutral server snapshot without authenticating, even with a private browser session", async () => {
    await source.signIn()
    function Probe() {
      const { snapshot } = useStudentListing()
      return (
        <span>
          {snapshot.status}:{snapshot.rows.length}
        </span>
      )
    }
    expect(renderToString(<Probe />)).toBe("<span>idle<!-- -->:<!-- -->0</span>")
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(observed.list).not.toHaveBeenCalled()
    expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("imports/renders on the server without a browser or authentication initialization", () => {
    vi.stubGlobal("window", undefined)
    function Probe() {
      return <span>{useStudentListing().snapshot.status}</span>
    }
    expect(renderToString(<Probe />)).toBe("<span>idle</span>")
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(observed.list).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("hydrates from the same neutral snapshot and activates once afterward without mismatch", async () => {
    await source.signIn()
    const renders: string[] = []
    function Probe() {
      const { snapshot } = useStudentListing()
      renders.push(snapshot.status)
      return (
        <span>
          {snapshot.status}:{snapshot.rows.length}
        </span>
      )
    }
    const container = document.createElement("div")
    container.innerHTML = renderToString(<Probe />)
    document.body.appendChild(container)
    renders.length = 0
    const errors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    wire.reply()
    try {
      await act(async () => {
        root = hydrateRoot(container, <Probe />, {
          onRecoverableError: (error) => errors.push(error),
        })
        await flush()
      })
      expect(renders[0]).toBe("idle")
      expect(container.textContent).toBe("ready:1")
      expect(errors).toEqual([])
      expect(observed.list).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
    } finally {
      act(() => {
        root?.unmount()
      })
      container.remove()
    }
    expect(
      observed.controllers.every((controller) => controller.getSnapshot().status === "idle"),
    ).toBe(true)
  })
})

describe("useStudentListing route ownership and Strict Mode", () => {
  it("coalesces Strict Mode setup-cleanup-setup into one logical initial load", async () => {
    const { attempt } = await source.signIn()
    wire.reply()
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    expect(view.result.current.snapshot.status).toBe("ready")
    expect(observed.list).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(attempt.dispose).not.toHaveBeenCalled()
    view.unmount()
    expect(
      observed.controllers.every((controller) => controller.getSnapshot().status === "idle"),
    ).toBe(true)
    expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
  })

  it("keeps its controller, actions, snapshot and view stable across normal re-renders", async () => {
    await source.signIn()
    wire.reply()
    const { result, rerender } = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    const view = result.current
    const count = observed.controllers.length
    const acquisitions = observed.getRuntime.mock.calls.length
    rerender()
    rerender()
    expect(result.current).toBe(view)
    expect(observed.controllers).toHaveLength(count)
    expect(observed.getRuntime).toHaveBeenCalledTimes(acquisitions)
    expect(observed.list).toHaveBeenCalledTimes(1)
  })

  it("never runs an authentication-state-driven initial request loop", async () => {
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    expect(view.result.current.snapshot.status).toBe("unauthenticated")
    await act(async () => {
      await source.signIn()
      await flush()
    })
    expect(view.result.current.snapshot.status).toBe("idle")
    expect(observed.list).not.toHaveBeenCalled()
    wire.reply()
    act(() => {
      view.result.current.actions.loadInitial()
      view.result.current.actions.loadInitial()
    })
    await act(flush)
    expect(view.result.current.snapshot.status).toBe("ready")
    expect(observed.list).toHaveBeenCalledTimes(1)
  })

  it("unmount clears protected route data and removes subscriptions without destroying auth", async () => {
    const { attempt } = await source.signIn()
    const destroy = vi.spyOn(source.h.runtime, "destroy")
    const invalidations = new Set<() => void>()
    const states = new Set<() => void>()
    const subscribeInvalidation = source.h.runtime.subscribeInvalidation
    const subscribe = source.h.runtime.subscribe
    vi.spyOn(source.h.runtime, "subscribeInvalidation").mockImplementation((listener) => {
      invalidations.add(listener)
      const off = subscribeInvalidation(listener)
      return () => {
        invalidations.delete(listener)
        off()
      }
    })
    vi.spyOn(source.h.runtime, "subscribe").mockImplementation((listener) => {
      states.add(listener)
      const off = subscribe(listener)
      return () => {
        states.delete(listener)
        off()
      }
    })
    wire.reply()
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    expect(view.result.current.snapshot.rows).toHaveLength(1)
    expect(invalidations.size).toBe(1)
    expect(states.size).toBe(1)
    view.unmount()
    expect(invalidations.size).toBe(0)
    expect(states.size).toBe(0)
    expect(
      observed.controllers.every((controller) => controller.getSnapshot().rows.length === 0),
    ).toBe(true)
    expect(destroy).not.toHaveBeenCalled()
    expect(attempt.dispose).not.toHaveBeenCalled()
    expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
    expect(vi.getTimerCount()).toBe(0)
  })

  it("returning to the route creates a fresh first-page listing, without retaining the old cursor", async () => {
    await source.signIn()
    wire.reply()
    const first = renderHook(() => useStudentListing())
    await act(flush)
    first.unmount()
    wire.reply({ items: [], nextCursor: null })
    const second = renderHook(() => useStudentListing())
    await act(flush)
    expect(second.result.current.snapshot).toEqual({ status: "empty", rows: [], hasMore: false })
    expect(observed.list).toHaveBeenCalledTimes(2)
    expect(observed.list.mock.calls.every(([options]) => options.cursor === undefined)).toBe(true)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("cancelled work from a prior Strict Mode owner cannot publish into a remounted route", async () => {
    await source.signIn()
    const delivered = controlledPromise<void>()
    observed.list.mockImplementationOnce(async (options) => {
      const page = await source.list(options)
      await delivered.promise
      return page
    })
    wire.reply({ items: [{ ...STUDENT, fullName: "Old Owner" }], nextCursor: null })
    const first = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    expect(first.result.current.snapshot.status).toBe("loading-initial")
    first.unmount()
    wire.reply({ items: [{ ...STUDENT, fullName: "New Owner" }], nextCursor: null })
    const second = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    const current = second.result.current
    await act(async () => {
      delivered.resolve()
      await flush()
    })
    expect(second.result.current).toBe(current)
    expect(current.snapshot.rows.map((row) => row.fullName)).toEqual(["New Owner"])
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("unmount during a shared refresh preserves another valid listing consumer", async () => {
    const { attempt } = await source.signIn(60)
    const first = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    expect(first.result.current.snapshot.status).toBe("refreshing")
    const other = source.list()
    first.unmount()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).not.toHaveBeenCalled()
    wire.reply()
    source.renew()
    expect((await other).kind).toBe("page")
    await flush()
    expect(
      observed.controllers.every((controller) => controller.getSnapshot().status === "idle"),
    ).toBe(true)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
})

describe("useStudentListing subscribed state and security", () => {
  it.each(["failure", "expiry"] as const)(
    "Strict Mode cannot restore accepted rows after nested %s recovery or expose its epoch",
    async (boundary) => {
      const { attempt } = await source.signIn()
      let recovered = false
      const off = source.h.runtime.subscribe(() => {
        const snapshot = source.h.runtime.getSnapshot()
        if (
          !recovered &&
          (boundary === "failure"
            ? snapshot.status === "recoverable-failure"
            : snapshot.status === "expired" && snapshot.recovery === "retry-refresh")
        ) {
          recovered = true
          void source.h.runtime.actions.retryRefresh()
        }
      })
      try {
        wire.reply()
        const view = renderHook(() => useStudentListing(), { wrapper })
        await act(flush)
        expect(view.result.current.snapshot.rows).toHaveLength(1)
        const epoch = source.h.runtime.getProtectedDataInvalidationEpoch()
        await act(async () => {
          if (boundary === "failure") {
            const failed = source.h.runtime.actions.retryRefresh()
            attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
            await failed
          } else source.advance(900_000)
          await flush()
        })
        expect(source.h.runtime.getProtectedDataInvalidationEpoch()).not.toBe(epoch)
        expect(view.result.current.snapshot.rows).toEqual([])
        await act(async () => {
          source.renew(attempt, boundary === "failure" ? 1 : 0)
          await flush()
        })
        view.rerender()
        await act(flush)
        expect(view.result.current.snapshot).toEqual({ status: "idle", rows: [], hasMore: false })
        expect(Reflect.ownKeys(view.result.current).sort()).toEqual(["actions", "snapshot"])
        expect(Reflect.ownKeys(view.result.current.snapshot).sort()).toEqual([
          "hasMore",
          "rows",
          "status",
        ])
        expect(Reflect.ownKeys(source.h.runtime.getSnapshot()).sort()).toEqual([
          "status",
          "teacherHint",
        ])
        expect(wire.fetch).toHaveBeenCalledTimes(1)
        expect(attempt.refresh).toHaveBeenCalledTimes(boundary === "failure" ? 2 : 1)
      } finally {
        off()
      }
    },
  )

  it("reflects synchronous invalidation without an independent React copy of protected rows", async () => {
    await source.signIn()
    wire.reply()
    function Probe() {
      const { snapshot } = useStudentListing()
      return (
        <span>
          {snapshot.status}:{snapshot.rows.map((row) => row.fullName).join(",")}
        </span>
      )
    }
    const view = render(<Probe />)
    await act(flush)
    expect(view.container.textContent).toBe("ready:Synthetic Student")
    act(() => {
      source.h.runtime.actions.logout()
      for (const controller of observed.controllers)
        expect(controller.getSnapshot().rows).toEqual([])
    })
    expect(view.container.textContent).toBe("unauthenticated:")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("exposes only stable safe snapshots and void UI actions", async () => {
    await source.signIn(900, false)
    wire.reply()
    const view = renderHook(() => useStudentListing())
    await act(flush)
    expect(Object.keys(view.result.current).sort()).toEqual(["actions", "snapshot"])
    expect(Object.keys(view.result.current.snapshot).sort()).toEqual(["hasMore", "rows", "status"])
    const serialized = JSON.stringify(view.result.current)
    for (const privateValue of [
      PAGE.nextCursor,
      "synthetic-access-original",
      "CredentialIdentity",
      "GuardedStudentsPage",
      "runtime",
      "teacherHint",
      "epoch",
      "cursor",
    ])
      expect(serialized.includes(privateValue)).toBe(false)
    expect(Object.isFrozen(view.result.current)).toBe(true)
    expect(view.result.current.snapshot.rows).toHaveLength(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(view.result.current.actions.loadInitial()).toBeUndefined()
  })

  it("explicit recovery is duplicate-safe in React and reloads only after verified completion", async () => {
    const { attempt } = await source.signIn()
    wire.reply()
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    const actions = view.result.current.actions
    act(() => {
      source.advance(900_000)
    })
    expect(view.result.current.snapshot.status).toBe("auth-recovery-required")
    act(() => {
      actions.retryRenewal()
      actions.retryRenewal()
    })
    expect(view.result.current.snapshot.status).toBe("recovering")
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    wire.reply({ items: [], nextCursor: null })
    await act(async () => {
      source.renew()
      await flush()
    })
    expect(view.result.current.snapshot.status).toBe("empty")
    expect(view.result.current.actions).toBe(actions)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(observed.list.mock.calls[1][0]).not.toHaveProperty("cursor")
  })

  it("recoverable failure clears the React view and cannot automatically renew on re-render", async () => {
    const { attempt } = await source.signIn(60)
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    await act(async () => {
      attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
      await flush()
    })
    expect(view.result.current.snapshot).toEqual({
      status: "auth-recovery-required",
      rows: [],
      hasMore: false,
    })
    view.rerender()
    view.rerender()
    await act(flush)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(observed.list).toHaveBeenCalledTimes(1)
  })

  it("discards a cancelled mocked adapter result without a React error or loading leak", async () => {
    await source.signIn()
    observed.list.mockResolvedValueOnce({ kind: "cancelled" } satisfies AuthenticatedStudentsResult)
    const view = renderHook(() => useStudentListing())
    await act(flush)
    expect(view.result.current.snapshot).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(observed.list).toHaveBeenCalledTimes(1)
  })

  it("unmount aborts a pending transport without waiting for late fulfillment", async () => {
    const { attempt } = await source.signIn()
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    const view = renderHook(() => useStudentListing(), { wrapper })
    await act(flush)
    view.unmount()
    expect(wire.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    late.resolve(jsonResponse(PAGE))
    await flush()
    expect(
      observed.controllers.every((controller) => controller.getSnapshot().rows.length === 0),
    ).toBe(true)
    expect(attempt.dispose).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
})
