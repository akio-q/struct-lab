import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readStudentsPageForPublication } from "@/lib/api/authenticated-students"
import { authFailure } from "@/lib/auth/errors"
import type { AuthActionResult } from "@/lib/auth/runtime-types"
import { createStudentListingController } from "@/lib/students/listing-controller"
import {
  acquire,
  API_ORIGIN,
  controlledPromise,
  flush,
  listingHarness,
  listingWire,
  PAGE,
  STUDENT,
} from "@/test/authenticated-students-support"
import { installAuthGuards, jsonResponse } from "@/test/auth-test-support"

// Real runtime/adapter/client/controller/publication guard. Only existing synthetic seams.
// The two original A-09 timer scenarios and their safety assertions are preserved below.
let source: ReturnType<typeof listingHarness>
let wire: ReturnType<typeof listingWire>
let guards: ReturnType<typeof installAuthGuards>
let cleanups: (() => void)[]
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  source = listingHarness()
  wire = listingWire()
  cleanups = []
})
afterEach(async () => {
  for (const off of cleanups.reverse()) off()
  source.h.runtime.destroy()
  await flush()
  expect(source.timers.every((timer) => !timer.active)).toBe(true)
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function owner(longRequest = false) {
  return createStudentListingController({
    getRuntime: () => source.h.runtime,
    // >60s validity is required at dispatch. A supported longer request deadline allows actual
    // expiry before timeout, without changing token metadata or production timeout policy.
    list: longRequest ? (options) => source.list({ ...options, timeoutMs: 120_000 }) : source.list,
  })
}
function recoverOnExpiry() {
  let recovery: Promise<AuthActionResult> | null = null
  const seen: symbol[] = []
  cleanups.push(
    source.h.runtime.subscribe(() => {
      const snapshot = source.h.runtime.getSnapshot()
      if (snapshot.status !== "expired" || snapshot.recovery !== "retry-refresh" || recovery) return
      seen.push(source.h.runtime.getProtectedDataInvalidationEpoch())
      recovery = source.h.runtime.actions.retryRefresh()
    }),
  )
  return {
    seen,
    get recovery() {
      return recovery
    },
  }
}
function requestedCursor(index: number) {
  return new URL(String(wire.fetch.mock.calls[index][0])).searchParams.get("cursor")
}
const empty = (status: string) => ({ status, rows: [], hasMore: false })

describe.each(["recovery-first", "listing-first"] as const)("A-09 %s", (order) => {
  it.each(["timer", "point-of-use"] as const)(
    "%s expiry discards idle accepted rows/cursor and recovery does not auto-list",
    async (detection) => {
      const { attempt } = await source.signIn()
      const runtime = source.h.runtime
      const access = await acquire(runtime)
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      let recovering: ReturnType<typeof recoverOnExpiry> | undefined
      if (order === "recovery-first") recovering = recoverOnExpiry()
      const controller = owner()
      wire.reply()
      cleanups.push(controller.activate())
      await flush()
      expect(controller.getSnapshot().rows).toHaveLength(1)
      expect(controller.getSnapshot().hasMore).toBe(true)
      if (order === "listing-first") recovering = recoverOnExpiry()

      source.advance(900_000, detection === "timer")
      if (detection === "point-of-use") expect(access.isCurrent()).toBe(false)
      const expired = runtime.getProtectedDataInvalidationEpoch()
      expect(expired).not.toBe(epoch)
      expect(recovering!.seen).toEqual([expired])
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      source.renew(attempt)
      expect(await recovering!.recovery).toEqual({ kind: "completed" })
      await flush()
      expect(controller.getSnapshot().rows).toEqual([])
      expect(controller.getSnapshot().hasMore).toBe(false)
      expect(controller.getSnapshot()).toEqual(empty("idle"))
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(expired)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      controller.actions.loadMore()
      await flush()
      expect(wire.fetch).toHaveBeenCalledTimes(1)

      wire.reply({ items: [{ ...STUDENT, fullName: "New page one" }], nextCursor: null })
      controller.actions.loadInitial()
      await flush()
      expect(requestedCursor(1)).toBeNull()
      expect(controller.getSnapshot().rows.map((row) => row.fullName)).toEqual(["New page one"])
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )

  it.each(["timer", "point-of-use"] as const)(
    "%s expiry retires an incremental GET before late 401 can replay or append",
    async (detection) => {
      const { attempt } = await source.signIn(61)
      const access = await acquire(source.h.runtime)
      let recovering: ReturnType<typeof recoverOnExpiry> | undefined
      if (order === "recovery-first") recovering = recoverOnExpiry()
      const controller = owner(true)
      wire.reply()
      cleanups.push(controller.activate())
      await flush()
      const late = controlledPromise<Response>()
      wire.enqueue(late.promise)
      controller.actions.loadMore()
      await flush()
      expect(requestedCursor(1)).toBe(PAGE.nextCursor)
      if (order === "listing-first") recovering = recoverOnExpiry()
      source.advance(61_000, detection === "timer")
      if (detection === "point-of-use") expect(access.isCurrent()).toBe(false)
      expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
      expect(controller.getSnapshot().rows).toEqual([])
      expect(controller.getSnapshot().hasMore).toBe(false)
      source.renew(attempt)
      expect(await recovering!.recovery).toEqual({ kind: "completed" })
      await flush()
      expect(controller.getSnapshot()).toEqual(empty("idle"))
      late.resolve(jsonResponse({}, 401))
      await flush()
      expect(controller.getSnapshot()).toEqual(empty("idle"))
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      wire.reply({ items: [STUDENT], nextCursor: null })
      controller.actions.loadInitial()
      await flush()
      expect(requestedCursor(2)).toBeNull()
      expect(controller.getSnapshot().rows).toHaveLength(1)
      expect(wire.fetch).toHaveBeenCalledTimes(3)
    },
  )

  it.each([200, 401, 403])(
    "late pre-expiry adapter %s cannot publish, replay or invalidate recovery",
    async (status) => {
      const { attempt } = await source.signIn(61)
      let recovering: ReturnType<typeof recoverOnExpiry> | undefined
      if (order === "recovery-first") recovering = recoverOnExpiry()
      const late = controlledPromise<Response>()
      wire.enqueue(late.promise)
      const old = source.list({ timeoutMs: 120_000 })
      await flush()
      if (order === "listing-first") recovering = recoverOnExpiry()
      source.advance(61_000)
      expect(await old).toEqual({ kind: "obsolete" })
      expect(wire.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
      source.renew(attempt)
      expect(await recovering!.recovery).toEqual({ kind: "completed" })
      wire.reply()
      const current = await source.list()
      late.resolve(jsonResponse(status === 200 ? PAGE : {}, status))
      await flush()
      expect(current.kind === "page" && readStudentsPageForPublication(current)).toEqual(PAGE)
      expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(attempt.dispose).not.toHaveBeenCalled()
    },
  )
})

describe("expiry establishment and renewal entry", () => {
  it.each([120, -120])(
    "actual expiry uses the existing SDK drift adjustment (%s seconds)",
    async (drift) => {
      const { attempt } = await source.signIn(61, true, "synthetic-drift-session", drift)
      const runtime = source.h.runtime
      const access = await acquire(runtime)
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      source.advance(60_999, false)
      expect(access.isCurrent()).toBe(false) // safety window is not actual expiry
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      source.advance(1, false)
      expect(access.isCurrent()).toBe(false)
      expect(runtime.getProtectedDataInvalidationEpoch()).not.toBe(epoch)
      expect(runtime.getSnapshot()).toEqual({
        status: "expired",
        reason: "access-expired",
        recovery: "retry-refresh",
      })
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it("actual expiry between acquisition and dispatch retires without bounded reacquisition or networking", async () => {
    const { attempt } = await source.signIn()
    const pending = source.list()
    source.advance(900_000, false)
    expect(await pending).toEqual({ kind: "obsolete" })
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(attempt.refresh).not.toHaveBeenCalled()
    const legitimate = source.list()
    wire.reply()
    source.renew(attempt)
    expect((await legitimate).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("a first 401 detecting expiry before timer delivery retires its replay but preserves requested shared renewal", async () => {
    const { attempt } = await source.signIn(61)
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    const old = source.list({ timeoutMs: 120_000 })
    await flush()
    source.advance(61_000, false)
    late.resolve(jsonResponse({}, 401))
    expect(await old).toEqual({ kind: "obsolete" })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    const legitimate = source.list()
    wire.reply()
    source.renew(attempt)
    expect((await legitimate).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("clears before old abort callbacks start recovery and old cleanup cannot retire its new first page", async () => {
    const { attempt } = await source.signIn(61)
    const runtime = source.h.runtime
    const timer = source.h.timers.find((timer) => timer.active)!
    const controller = owner(true)
    wire.reply()
    cleanups.push(controller.activate())
    await flush()
    const late = controlledPromise<Response>()
    let abortView: unknown
    wire.enqueue(() => {
      wire.fetch.mock.calls[1][1]?.signal?.addEventListener("abort", () => {
        abortView = controller.getSnapshot()
        controller.actions.retryRenewal()
      })
      return late.promise
    })
    controller.actions.loadMore()
    await flush()
    source.advance(61_000)
    expect(abortView).toEqual(empty("auth-recovery-required"))
    expect(controller.getSnapshot().status).toBe("recovering")
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    const current = controlledPromise<Response>()
    wire.enqueue(current.promise)
    source.renew(attempt)
    await flush()
    expect(controller.getSnapshot().status).toBe("loading-initial")
    timer.callback()
    late.resolve(jsonResponse({}, 403))
    await flush()
    expect(wire.fetch.mock.calls[2][1]?.signal?.aborted).toBe(false)
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    current.resolve(jsonResponse({ items: [STUDENT], nextCursor: null }))
    await flush()
    expect(controller.getSnapshot().rows).toHaveLength(1)
    expect(requestedCursor(2)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it.each(["acquire", "renewRejected", "retryRefresh"] as const)(
    "%s detects actual expiry before a suspended timer and joins reentrant recovery once",
    async (entry) => {
      const { attempt } = await source.signIn()
      const runtime = source.h.runtime
      const access = await acquire(runtime)
      const oldEpoch = runtime.getProtectedDataInvalidationEpoch()
      const recovering = recoverOnExpiry()
      const controller = owner()
      wire.reply()
      cleanups.push(controller.activate())
      await flush()
      source.advance(900_000, false)
      expect(runtime.getSnapshot().status).toBe("authenticated")
      const pending =
        entry === "acquire"
          ? runtime.credentials.acquire()
          : entry === "renewRejected"
            ? runtime.credentials.renewRejected(access.identity)
            : runtime.actions.retryRefresh()
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      expect(epoch).not.toBe(oldEpoch)
      expect(recovering.seen).toEqual([epoch])
      expect(controller.getSnapshot().rows).toEqual([])
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      source.renew(attempt)
      expect((await pending).kind).toBe(entry === "retryRefresh" ? "completed" : "credential")
      expect(await recovering.recovery).toEqual({ kind: "completed" })
      await flush()
      expect(controller.getSnapshot()).toEqual(empty("idle"))
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )

  it("the expiry-detecting listing retires; valid post-boundary callers join the same on-demand flight", async () => {
    const { attempt } = await source.signIn()
    source.advance(900_000, false)
    const detecting = source.list()
    expect(await detecting).toEqual({ kind: "obsolete" })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
    const epoch = source.h.runtime.getProtectedDataInvalidationEpoch()
    const abort = new AbortController()
    const cancelled = source.list({ signal: abort.signal })
    const valid = source.list()
    abort.abort()
    expect(await cancelled).toEqual({ kind: "cancelled" })
    wire.reply()
    source.renew(attempt)
    const result = await valid
    expect(result.kind === "page" && readStudentsPageForPublication(result)).toEqual(PAGE)
    expect(source.h.runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).not.toHaveBeenCalled()
  })

  it("repeat expired reads and old timer delivery never rotate or republish an established expiry", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    const access = await acquire(runtime)
    const timer = source.h.timers.find((timer) => timer.active)!
    const observed = vi.fn(() => {
      if (runtime.getSnapshot().status === "expired") expect(access.isCurrent()).toBe(false)
    })
    cleanups.push(runtime.subscribe(observed))
    source.advance(900_000, false)
    expect(access.readAccessToken()).toBeNull()
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    expect(observed).toHaveBeenCalledTimes(1)
    for (let index = 0; index < 3; index++) {
      expect(access.isCurrent()).toBe(false)
      timer.callback()
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    }
    expect(observed).toHaveBeenCalledTimes(1)
    const flight = runtime.actions.retryRefresh()
    expect(access.isCurrent()).toBe(false)
    timer.callback()
    source.renew(attempt)
    expect(await flight).toEqual({ kind: "completed" })
    timer.callback()
    expect(access.isCurrent()).toBe(false)
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it.each(["timer", "point-of-use"] as const)(
    "explicit controller recovery after %s expiry restarts page one once",
    async (detection) => {
      const { attempt } = await source.signIn()
      const access = await acquire(source.h.runtime)
      const controller = owner()
      wire.reply()
      cleanups.push(controller.activate())
      await flush()
      source.advance(900_000, detection === "timer")
      if (detection === "point-of-use") expect(access.isCurrent()).toBe(false)
      const epoch = source.h.runtime.getProtectedDataInvalidationEpoch()
      expect(controller.getSnapshot()).toEqual(empty("auth-recovery-required"))
      controller.actions.retryRenewal()
      controller.actions.retryRenewal()
      expect(controller.getSnapshot().status).toBe("recovering")
      expect(source.h.runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      wire.reply({ items: [STUDENT], nextCursor: null })
      source.renew(attempt)
      await flush()
      expect(controller.getSnapshot().status).toBe("ready")
      expect(controller.getSnapshot().rows).toHaveLength(1)
      expect(requestedCursor(1)).toBeNull()
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )

  it("point-of-publication expiry invalidates a real ticket before nested recovery can obscure it", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    const recovering = recoverOnExpiry()
    wire.reply()
    const ticket = await source.list()
    if (ticket.kind !== "page") throw new Error("Expected actual guarded ticket")
    expect(readStudentsPageForPublication(ticket)).toEqual(PAGE)
    source.advance(900_000, false)
    expect(readStudentsPageForPublication(ticket)).toBeNull()
    expect(runtime.getProtectedDataInvalidationEpoch()).not.toBe(epoch)
    source.renew(attempt)
    expect(await recovering.recovery).toEqual({ kind: "completed" })
    expect(readStudentsPageForPublication(ticket)).toBeNull()
    expect(Reflect.ownKeys(ticket)).toEqual(["kind"])
    expect(JSON.stringify(ticket)).toBe('"[GuardedStudentsPage]"')
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it.each(["near-expiry", "ordinary"] as const)(
    "%s successful renewal preserves accepted rows without rotating the boundary",
    async (kind) => {
      const { attempt } = await source.signIn()
      const runtime = source.h.runtime
      const controller = owner()
      wire.reply()
      cleanups.push(controller.activate())
      await flush()
      const rows = controller.getSnapshot().rows
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      if (kind === "near-expiry") source.advance(840_000)
      const pending =
        kind === "near-expiry" ? runtime.credentials.acquire() : runtime.actions.retryRefresh()
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      source.renew(attempt)
      await pending
      await flush()
      expect(controller.getSnapshot().rows).toBe(rows)
      expect(controller.getSnapshot().hasMore).toBe(true)
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )

  it("an already valid flight crossing old-token expiry does not introduce a new boundary", async () => {
    const { attempt, session } = await source.signIn(61)
    const runtime = source.h.runtime
    const access = await acquire(runtime)
    const controller = owner()
    wire.reply()
    cleanups.push(controller.activate())
    await flush()
    const rows = controller.getSnapshot().rows
    const timer = source.h.timers.find((timer) => timer.active)!
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    source.advance(2_000)
    const flight = runtime.credentials.acquire()
    session.revoke()
    source.advance(59_000) // old access expiry reached, but flight is still inside its 60s deadline
    timer.callback()
    expect(access.isCurrent()).toBe(false)
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    const joined = runtime.credentials.acquire()
    source.renew(attempt)
    expect((await flight).kind).toBe("credential")
    expect((await joined).kind).toBe("credential")
    await flush()
    expect(controller.getSnapshot().rows).toBe(rows)
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("replacement credentials permit distinct consecutive genuine expiry boundaries", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    const epochs = new Set([runtime.getProtectedDataInvalidationEpoch()])
    for (let index = 0; index < 2; index++) {
      const access = await acquire(runtime)
      source.advance(900_000)
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      expect(epochs.has(epoch)).toBe(false)
      epochs.add(epoch)
      expect(access.isCurrent()).toBe(false)
      const recovery = runtime.actions.retryRefresh()
      source.renew(attempt, index)
      expect(await recovery).toEqual({ kind: "completed" })
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    }
    expect(epochs.size).toBe(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("recoverable failure after expiry establishes another durable boundary without a loop", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    source.advance(900_000)
    const expiry = runtime.getProtectedDataInvalidationEpoch()
    const pending = source.list()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    expect(await pending).toEqual({ kind: "auth-recovery-required" })
    const failed = runtime.getProtectedDataInvalidationEpoch()
    expect(failed).not.toBe(expiry)
    expect(await source.list()).toEqual({ kind: "auth-recovery-required" })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    const explicit = runtime.actions.retryRefresh()
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(failed)
    source.renew(attempt, 1)
    expect(await explicit).toEqual({ kind: "completed" })
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(failed)
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("expiry of an already failure-blocked handle does not retire legitimate explicit controller recovery", async () => {
    const { attempt } = await source.signIn(61)
    const runtime = source.h.runtime
    const controller = owner()
    wire.reply()
    cleanups.push(controller.activate())
    await flush()
    const pending = runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    await pending
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    source.advance(61_000, false)
    controller.actions.retryRenewal()
    expect(controller.getSnapshot().status).toBe("recovering")
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    wire.reply({ items: [STUDENT], nextCursor: null })
    source.renew(attempt, 1)
    await flush()
    expect(controller.getSnapshot().status).toBe("ready")
    expect(controller.getSnapshot().rows).toHaveLength(1)
    expect(requestedCursor(1)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it.each(["logout", "replacement"] as const)(
    "reentrant %s at expiry cannot let the outer renewal overwrite a new lifecycle",
    async (event) => {
      const { attempt } = await source.signIn()
      const runtime = source.h.runtime
      let replacement: ReturnType<typeof source.signIn> | null = null
      cleanups.push(
        runtime.subscribe(() => {
          if (runtime.getSnapshot().status !== "expired") return
          if (event === "logout") runtime.actions.logout()
          else replacement = source.signIn(900, true, "synthetic-replacement", 0, true)
        }),
      )
      source.advance(900_000, false)
      expect(await runtime.actions.retryRefresh()).toEqual({ kind: "obsolete" })
      if (replacement) await replacement
      expect(runtime.getSnapshot().status).toBe(
        event === "logout" ? "unauthenticated" : "authenticated",
      )
      expect(attempt.refresh).not.toHaveBeenCalled()
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      if (event === "replacement") expect(source.h.attempts[1].refresh).not.toHaveBeenCalled()
      expect(wire.fetch).not.toHaveBeenCalled()
    },
  )
})
