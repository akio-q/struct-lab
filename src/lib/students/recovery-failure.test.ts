import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readStudentsPageForPublication } from "@/lib/api/authenticated-students"
import { authFailure } from "@/lib/auth/errors"
import type { AuthActionResult, AuthRuntime } from "@/lib/auth/runtime-types"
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

// Permanent conversion of all six preserved A-01 diagnostics. Runtime, adapter, HTTP client,
// publication guard and controller are real; only attempts, clocks and transport are synthetic.
// Original failing source/results remain untouched outside the repository (see checkpoint record).
type Order = "recovery-first" | "listing-first"
let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof listingWire>
let source: ReturnType<typeof listingHarness>
let cleanups: (() => void)[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  wire = listingWire()
  source = listingHarness()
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

function recoverySubscriber(runtime: AuthRuntime = source.h.runtime) {
  let explicit: Promise<AuthActionResult> | null = null
  const trace: string[] = []
  cleanups.push(
    runtime.subscribe(() => {
      if (runtime.getSnapshot().status !== "recoverable-failure" || explicit !== null) return
      trace.push("recoverable-failure")
      // Artificial but reachable via the existing runtime interface, not a shipped UI callback.
      explicit = runtime.actions.retryRefresh()
      trace.push(runtime.getSnapshot().status)
    }),
  )
  return {
    trace,
    get explicit() {
      return explicit
    },
  }
}

function lateObserver(runtime = source.h.runtime) {
  const trace: string[] = []
  cleanups.push(runtime.subscribe(() => trace.push(runtime.getSnapshot().status)))
  return trace
}

function controller() {
  return createStudentListingController({ getRuntime: () => source.h.runtime, list: source.list })
}

function cursor(index: number) {
  return new URL(String(wire.fetch.mock.calls[index][0])).searchParams.get("cursor")
}

const transient = () => authFailure("refresh-unavailable", "retry-refresh")
const retiredKind = (order: Order) =>
  order === "recovery-first" ? "obsolete" : "auth-recovery-required"

describe.each(["recovery-first", "listing-first"] as const)("A-01 %s", (order: Order) => {
  it("retires a delayed first-401 consumer before explicit recovery can revive it", async () => {
    const { attempt } = await source.signIn()
    let recovering: ReturnType<typeof recoverySubscriber> | undefined
    if (order === "recovery-first") recovering = recoverySubscriber()
    const late = controlledPromise<Response>()
    wire.reply({}, 401)
    wire.enqueue(late.promise)
    const first = source.list({ limit: 20, cursor: "diagnostic-A" })
    let delayedKind: string | null = null
    const delayed = source.list({ limit: 20, cursor: "diagnostic-B" })
    void delayed.then((result) => {
      delayedKind = result.kind
    })
    if (order === "listing-first") recovering = recoverySubscriber()
    const observed = lateObserver()
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(2)

    attempt.renewals[0].resolve(transient())
    await flush()
    expect(await first).toEqual({ kind: retiredKind(order) })
    expect(delayedKind).toBe(retiredKind(order))
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    expect(recovering!.trace).toEqual(["recoverable-failure", "refreshing"])
    expect(observed).not.toContain("recoverable-failure")
    source.renew(attempt, 1)
    expect(await recovering!.explicit).toEqual({ kind: "completed" })
    late.resolve(jsonResponse({}, 401))
    await flush()
    const result = await delayed
    expect(result.kind).toBe(retiredKind(order))
    expect(result.kind === "page" && readStudentsPageForPublication(result) !== null).toBe(false)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)

    wire.reply()
    const legitimate = await source.list()
    expect(legitimate.kind === "page" && readStudentsPageForPublication(legitimate)).toEqual(PAGE)
    expect(cursor(2)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it("discards accepted private rows after failed renewal even with no pending listing", async () => {
    const { attempt } = await source.signIn()
    let recovering: ReturnType<typeof recoverySubscriber> | undefined
    if (order === "recovery-first") recovering = recoverySubscriber()
    const owner = controller()
    wire.reply()
    cleanups.push(owner.activate())
    await flush()
    expect(owner.getSnapshot().status).toBe("ready")
    expect(owner.getSnapshot().rows).toHaveLength(1)
    expect(owner.getSnapshot().hasMore).toBe(true)
    if (order === "listing-first") recovering = recoverySubscriber()
    lateObserver()

    const first = source.h.runtime.actions.retryRefresh()
    expect(owner.getSnapshot()).toEqual({ status: "refreshing", rows: [], hasMore: false })
    attempt.renewals[0].resolve(transient())
    await first
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    source.renew(attempt, 1)
    expect(await recovering!.explicit).toEqual({ kind: "completed" })
    await flush()
    expect(owner.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    owner.actions.loadMore()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(1)

    wire.reply({ items: [STUDENT], nextCursor: null })
    owner.actions.loadInitial()
    await flush()
    expect(cursor(1)).toBeNull()
    expect(owner.getSnapshot().rows).toHaveLength(1)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("retires the controller's pending incremental GET before delayed 401 replay", async () => {
    const { attempt } = await source.signIn()
    let recovering: ReturnType<typeof recoverySubscriber> | undefined
    if (order === "recovery-first") recovering = recoverySubscriber()
    const owner = controller()
    wire.reply()
    cleanups.push(owner.activate())
    await flush()
    expect(owner.getSnapshot().rows).toHaveLength(1)
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    owner.actions.loadMore()
    await flush()
    expect(cursor(1)).toBe(PAGE.nextCursor)
    wire.reply({}, 401)
    const other = source.list({ limit: 20, cursor: "diagnostic-other" })
    if (order === "listing-first") recovering = recoverySubscriber()
    lateObserver()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve(transient())
    await flush()
    expect(await other).toEqual({ kind: retiredKind(order) })
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    source.renew(attempt, 1)
    expect(await recovering!.explicit).toEqual({ kind: "completed" })
    await flush()
    expect(owner.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    late.resolve(jsonResponse({}, 401))
    await flush()
    expect(owner.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)

    wire.reply({ items: [{ ...STUDENT, studentId: "legitimate-next" }], nextCursor: null })
    owner.actions.loadInitial()
    await flush()
    expect(cursor(3)).toBeNull()
    expect(owner.getSnapshot().rows.map((row) => row.studentId)).toEqual(["legitimate-next"])
    expect(wire.fetch).toHaveBeenCalledTimes(4)
  })
})

describe("durable protected-data invalidation epoch", () => {
  it("is pure, changes before observers, persists through recovery, and is distinct from revision/generation", async () => {
    const runtime = source.h.runtime
    const initial = runtime.getProtectedDataInvalidationEpoch()
    expect(typeof initial).toBe("symbol")
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(initial)
    expect(source.h.attempts).toHaveLength(0)
    expect(source.h.timers).toHaveLength(0)
    const { attempt } = await source.signIn()
    const old = await acquire(runtime)
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(initial)
    const seen: symbol[] = []
    cleanups.push(
      runtime.subscribe(() => {
        if (runtime.getSnapshot().status === "recoverable-failure")
          seen.push(runtime.getProtectedDataInvalidationEpoch())
      }),
    )
    const invalidation = vi.fn()
    cleanups.push(runtime.subscribeInvalidation(invalidation))
    const flight = runtime.actions.retryRefresh()
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(initial)
    attempt.renewals[0].resolve(transient())
    expect((await flight).kind).toBe("failure")
    const failed = runtime.getProtectedDataInvalidationEpoch()
    expect(failed).not.toBe(initial)
    expect(seen).toEqual([failed])
    expect(runtime.credentials.isCurrent(old.identity)).toBe(true)
    expect(old.isCurrent()).toBe(false)
    expect(attempt.dispose).not.toHaveBeenCalled()
    expect(invalidation).not.toHaveBeenCalled()
    expect(Reflect.ownKeys(runtime.getSnapshot()).sort()).toEqual([
      "error",
      "status",
      "teacherHint",
    ])
    expect(Reflect.ownKeys(runtime.actions).sort()).toEqual([
      "cancelChallenge",
      "completeNewPassword",
      "logout",
      "retryRefresh",
      "signIn",
    ])

    const recovery = runtime.actions.retryRefresh()
    source.renew(attempt, 1)
    expect(await recovery).toEqual({ kind: "completed" })
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(failed)
    const replacement = await acquire(runtime)
    expect(replacement.identity).not.toBe(old.identity)
    expect(runtime.credentials.isCurrent(old.identity)).toBe(false)
    const delayed401 = await runtime.credentials.renewRejected(old.identity)
    expect(delayed401.kind === "credential" && delayed401.credential.identity).toBe(
      replacement.identity,
    )
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    runtime.actions.logout()
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(failed)
    await source.signIn()
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(failed)
    expect(await runtime.credentials.renewRejected(old.identity)).toEqual({ kind: "obsolete" })
  })

  it("ordinary successful refresh never changes the invalidation epoch", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    const old = await acquire(runtime)
    const flight = runtime.actions.retryRefresh()
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    source.renew(attempt)
    expect(await flight).toEqual({ kind: "completed" })
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    expect(runtime.credentials.isCurrent(old.identity)).toBe(false)
    expect((await acquire(runtime)).isCurrent()).toBe(true)
  })

  it("consecutive accepted failures use fresh identities without automatic retries", async () => {
    const { attempt } = await source.signIn()
    const runtime = source.h.runtime
    const epochs = new Set([runtime.getProtectedDataInvalidationEpoch()])
    for (let index = 0; index < 3; index++) {
      const flight = runtime.actions.retryRefresh()
      attempt.renewals[index].resolve(transient())
      expect((await flight).kind).toBe("failure")
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      expect(epochs.has(epoch)).toBe(false)
      epochs.add(epoch)
      expect(await source.list()).toEqual({ kind: "auth-recovery-required" })
      await flush()
      expect(attempt.refresh).toHaveBeenCalledTimes(index + 1)
    }
    expect(epochs.size).toBe(4)
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(attempt.dispose).not.toHaveBeenCalled()
  })

  it("changes for expiry but not sign-in failure or terminal retirement", async () => {
    const runtime = source.h.runtime
    const epoch = runtime.getProtectedDataInvalidationEpoch()
    const pending = runtime.actions.signIn("synthetic@example.test", "synthetic-password")
    source.h.attempts[0].signInResult.resolve(authFailure("authentication-failed"))
    expect((await pending).kind).toBe("failure")
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
    const { attempt } = await source.signIn()
    source.advance(900_000)
    expect(runtime.getSnapshot().status).toBe("expired")
    const expiredEpoch = runtime.getProtectedDataInvalidationEpoch()
    expect(expiredEpoch).not.toBe(epoch)
    const recovery = runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(authFailure("refresh-rejected"))
    expect((await recovery).kind).toBe("failure")
    expect(runtime.getProtectedDataInvalidationEpoch()).toBe(expiredEpoch)
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it.each(["logout", "replacement"] as const)(
    "late unaccepted refresh failure after %s cannot change the boundary",
    async (event) => {
      const { attempt } = await source.signIn()
      const runtime = source.h.runtime
      const epoch = runtime.getProtectedDataInvalidationEpoch()
      const old = runtime.actions.retryRefresh()
      if (event === "logout") runtime.actions.logout()
      else await source.signIn(900, true, "synthetic-new-session", 0, true)
      expect(await old).toEqual({ kind: "obsolete" })
      attempt.renewals[0].resolve(transient())
      await flush()
      expect(runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      expect(runtime.getSnapshot().status).toBe(
        event === "logout" ? "unauthenticated" : "authenticated",
      )
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )
})

describe("failure-boundary acquisition, transport and publication", () => {
  it("retires an already-dispatched replay across failed renewal and does not renew again", async () => {
    const { attempt } = await source.signIn()
    recoverySubscriber()
    const late = controlledPromise<Response>()
    wire.reply({}, 401)
    const old = source.list()
    await flush()
    wire.enqueue(late.promise)
    source.renew(attempt)
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[1].resolve(transient())
    await failed
    expect(await old).toEqual({ kind: "obsolete" })
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    source.renew(attempt, 2)
    await flush()
    late.resolve(jsonResponse({}, 401))
    await flush()
    expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(3)
  })

  it("retires concurrent pending acquisitions but cancellation leaves legitimate shared recovery alive", async () => {
    const { attempt } = await source.signIn(30)
    recoverySubscriber()
    const a = source.list()
    const b = source.list()
    await flush()
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve(transient())
    expect(await a).toEqual({ kind: "obsolete" })
    expect(await b).toEqual({ kind: "obsolete" })
    const abort = new AbortController()
    const cancelled = source.list({ signal: abort.signal })
    const legitimate = source.list()
    abort.abort()
    expect(await cancelled).toEqual({ kind: "cancelled" })
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    wire.reply()
    source.renew(attempt, 1)
    const result = await legitimate
    expect(result.kind === "page" && readStudentsPageForPublication(result)).toEqual(PAGE)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
    expect(attempt.dispose).not.toHaveBeenCalled()
  })

  it.each(["success", "401", "403", "network"] as const)(
    "late pre-failure %s cannot publish, replay, invalidate or overwrite legitimate recovery",
    async (completion) => {
      const { attempt } = await source.signIn()
      recoverySubscriber()
      const late = controlledPromise<Response>()
      const abort = new AbortController()
      const add = vi.spyOn(abort.signal, "addEventListener")
      const remove = vi.spyOn(abort.signal, "removeEventListener")
      wire.enqueue(late.promise)
      const old = source.list({ signal: abort.signal })
      await flush()
      const failed = source.h.runtime.actions.retryRefresh()
      attempt.renewals[0].resolve(transient())
      await failed
      expect(await old).toEqual({ kind: "obsolete" })
      expect(wire.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
      expect(add).toHaveBeenCalledTimes(1)
      expect(remove).toHaveBeenCalledTimes(1)
      expect(source.timers.every((timer) => !timer.active)).toBe(true)
      source.renew(attempt, 1)
      await flush()
      wire.reply()
      const current = await source.list()
      if (completion === "network") late.reject(new Error("synthetic late transport"))
      else
        late.resolve(
          jsonResponse(
            completion === "success" ? PAGE : {},
            completion === "success" ? 200 : Number(completion),
          ),
        )
      await flush()
      expect(source.h.runtime.getSnapshot().status).toBe("authenticated")
      expect(current.kind === "page" && readStudentsPageForPublication(current)).toEqual(PAGE)
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(2)
      expect(attempt.dispose).not.toHaveBeenCalled()
    },
  )

  it("retires work during real response-body consumption, including a late valid body", async () => {
    const { attempt } = await source.signIn()
    recoverySubscriber()
    let body!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(value) {
        body = value
      },
    })
    wire.enqueue(new Response(stream, { headers: { "Content-Type": "application/json" } }))
    const pending = source.list()
    await flush()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    expect(await pending).toEqual({ kind: "obsolete" })
    source.renew(attempt, 1)
    await flush()
    body.enqueue(new TextEncoder().encode(JSON.stringify(PAGE)))
    body.close()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it("a pre-failure completed ticket cannot be validated after nested successful recovery", async () => {
    const { attempt } = await source.signIn()
    wire.reply()
    const ticket = await source.list()
    if (ticket.kind !== "page") throw new Error("Expected actual guarded page")
    expect(readStudentsPageForPublication(ticket)).toEqual(PAGE)
    expect(JSON.stringify(ticket)).toBe('"[GuardedStudentsPage]"')
    expect(Reflect.ownKeys(ticket)).toEqual(["kind"])
    recoverySubscriber()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    source.renew(attempt, 1)
    await flush()
    expect(readStudentsPageForPublication(ticket)).toBeNull()
    expect(readStudentsPageForPublication(ticket)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })
})

describe("controller failure-boundary reentrancy", () => {
  it("explicit controller recovery restarts page one exactly once after failed renewal", async () => {
    const { attempt } = await source.signIn()
    const owner = controller()
    wire.reply()
    cleanups.push(owner.activate())
    await flush()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    expect(owner.getSnapshot()).toEqual({
      status: "auth-recovery-required",
      rows: [],
      hasMore: false,
    })
    owner.actions.retryRenewal()
    owner.actions.retryRenewal()
    expect(owner.getSnapshot().status).toBe("recovering")
    wire.reply({ items: [STUDENT], nextCursor: null })
    source.renew(attempt, 1)
    await flush()
    expect(owner.getSnapshot().status).toBe("ready")
    expect(owner.getSnapshot().rows).toHaveLength(1)
    expect(cursor(1)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it("marks the failure processed before reentrant controller recovery and duplicate old notification", async () => {
    const { attempt } = await source.signIn()
    const owner = controller()
    cleanups.push(
      owner.subscribe(() => {
        if (owner.getSnapshot().status === "auth-recovery-required") owner.actions.retryRenewal()
      }),
    )
    wire.reply()
    cleanups.push(owner.activate())
    await flush()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    expect(owner.getSnapshot().status).toBe("recovering")
    wire.reply({ items: [STUDENT], nextCursor: null })
    source.renew(attempt, 1)
    await flush()
    expect(owner.getSnapshot().status).toBe("ready")
    expect(owner.getSnapshot().rows).toHaveLength(1)
    expect(cursor(1)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it("clears before an old abort callback starts recovery; old cleanup cannot abort the new GET", async () => {
    const { attempt } = await source.signIn()
    const owner = controller()
    wire.reply()
    cleanups.push(owner.activate())
    await flush()
    const late = controlledPromise<Response>()
    let abortView: unknown
    wire.enqueue(() => {
      wire.fetch.mock.calls[1][1]?.signal?.addEventListener("abort", () => {
        abortView = owner.getSnapshot()
        owner.actions.retryRenewal()
      })
      return late.promise
    })
    owner.actions.loadMore()
    await flush()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    expect(abortView).toEqual({ status: "auth-recovery-required", rows: [], hasMore: false })
    expect(owner.getSnapshot().status).toBe("recovering")
    const newer = controlledPromise<Response>()
    wire.enqueue(newer.promise)
    source.renew(attempt, 1)
    await flush()
    expect(owner.getSnapshot().status).toBe("loading-initial")
    expect(wire.fetch.mock.calls[2][1]?.signal?.aborted).toBe(false)
    late.resolve(jsonResponse({}, 403))
    await flush()
    expect(owner.getSnapshot().status).toBe("loading-initial")
    expect(wire.fetch.mock.calls[2][1]?.signal?.aborted).toBe(false)
    newer.resolve(jsonResponse({ items: [STUDENT], nextCursor: null }))
    await flush()
    expect(owner.getSnapshot().status).toBe("ready")
    expect(owner.getSnapshot().rows).toHaveLength(1)
    expect(cursor(2)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(2)
  })

  it.each(["logout", "replacement"] as const)(
    "%s during nested recovery rejects old completions and preserves the new lifecycle",
    async (event) => {
      const { attempt } = await source.signIn()
      const recovering = recoverySubscriber()
      const owner = controller()
      wire.reply()
      cleanups.push(owner.activate())
      await flush()
      const late = controlledPromise<Response>()
      wire.enqueue(late.promise)
      owner.actions.loadMore()
      await flush()
      const failed = source.h.runtime.actions.retryRefresh()
      attempt.renewals[0].resolve(transient())
      await failed
      const epoch = source.h.runtime.getProtectedDataInvalidationEpoch()
      if (event === "logout") source.h.runtime.actions.logout()
      else await source.signIn(900, true, "synthetic-new-session", 0, true)
      source.renew(attempt, 1)
      late.resolve(jsonResponse(PAGE))
      await flush()
      expect(await recovering.explicit).toEqual({ kind: "obsolete" })
      expect(owner.getSnapshot()).toEqual({
        status: event === "logout" ? "unauthenticated" : "idle",
        rows: [],
        hasMore: false,
      })
      expect(source.h.runtime.getProtectedDataInvalidationEpoch()).toBe(epoch)
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(2)
      if (event === "replacement") {
        wire.reply({ items: [STUDENT], nextCursor: null })
        owner.actions.loadInitial()
        await flush()
        expect(owner.getSnapshot().rows).toHaveLength(1)
        expect(cursor(2)).toBeNull()
        expect(source.h.attempts[1].refresh).not.toHaveBeenCalled()
      }
    },
  )

  it("old route cleanup cannot retire a new activation created from the cleared-state observer", async () => {
    const { attempt } = await source.signIn()
    const owner = controller()
    wire.reply()
    const oldOff = owner.activate()
    cleanups.push(oldOff)
    await flush()
    let replaced = false
    cleanups.push(
      owner.subscribe(() => {
        if (
          !replaced &&
          owner.getSnapshot().status === "auth-recovery-required" &&
          source.h.runtime.getProtectedDataInvalidationEpoch() !== initialEpoch
        ) {
          replaced = true
          oldOff()
          cleanups.push(owner.activate())
        }
      }),
    )
    recoverySubscriber()
    const initialEpoch = source.h.runtime.getProtectedDataInvalidationEpoch()
    const failed = source.h.runtime.actions.retryRefresh()
    attempt.renewals[0].resolve(transient())
    await failed
    expect(replaced).toBe(true)
    source.renew(attempt, 1)
    await flush()
    oldOff()
    wire.reply()
    owner.actions.loadInitial()
    await flush()
    expect(owner.getSnapshot().status).toBe("ready")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(cursor(1)).toBeNull()
  })
})
