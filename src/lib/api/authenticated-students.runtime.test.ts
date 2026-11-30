import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readStudentsPageForPublication } from "@/lib/api/authenticated-students"
import { DEFAULT_TIMEOUT_MS } from "@/lib/api/client"
import { AUTH_TIMING } from "@/lib/auth/auth-runtime"
import { authFailure } from "@/lib/auth/errors"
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

let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof listingWire>
let harnesses: ReturnType<typeof listingHarness>[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  wire = listingWire()
  harnesses = []
})

afterEach(async () => {
  for (const value of harnesses) value.h.runtime.destroy()
  await flush()
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function harness() {
  const value = listingHarness()
  harnesses.push(value)
  return value
}

async function authenticated(remaining = 900, teacherHint = true, drift = 0) {
  const value = harness()
  const session = await value.signIn(remaining, teacherHint, "synthetic-access-original", drift)
  return { ...value, ...session }
}

function bodyResponse(status: number, body: Promise<string>): Response {
  return { status, text: () => body } as Response
}

describe("authenticated listing with real runtime: acquisition", () => {
  it("sends one access-token GET, including when teacherHint is false", async () => {
    const { list, attempt } = await authenticated(900, false)
    wire.reply()
    const result = await list()
    expect(result.kind).toBe("page")
    if (result.kind === "page") expect(readStudentsPageForPublication(result)).toEqual(PAGE)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(wire.header() === "Bearer synthetic-access-original").toBe(true)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("sends nothing for an unauthenticated document", async () => {
    const { list, h } = harness()
    expect(await list()).toEqual({ kind: "auth-required" })
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(h.createAttempt).not.toHaveBeenCalled()
  })

  it.each([60, 59, 0, -10])(
    "acquires through on-demand renewal at %s seconds remaining",
    async (remaining) => {
      const { list, h, attempt, advance, renew } = await authenticated()
      advance((900 - remaining) * 1000)
      wire.reply()
      const a = list()
      const b = list()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(wire.fetch).not.toHaveBeenCalled()
      wire.reply()
      renew()
      expect((await a).kind).toBe("page")
      expect((await b).kind).toBe("page")
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(h.runtime.getSnapshot().status).toBe("authenticated")
    },
  )

  it.each([120, -120])("preserves the runtime clock-drift policy (%s seconds)", async (drift) => {
    const { list, advance, attempt, renew } = await authenticated(61, true, drift)
    wire.reply()
    expect((await list()).kind).toBe("page")
    expect(attempt.refresh).not.toHaveBeenCalled()
    advance(1000)
    const pending = list()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    wire.reply()
    renew()
    expect((await pending).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })
})

describe("authenticated listing with real runtime: bounded replay", () => {
  it("renews once for 401 and preserves captured pagination/timeout across its one replay", async () => {
    const { list, attempt, renew } = await authenticated()
    const options = { limit: 7, cursor: " opaque +/= &cursor ", timeoutMs: 1234 }
    wire.reply({ error: "Unauthorized" }, 401)
    wire.reply()
    const pending = list(options)
    options.limit = 90
    options.cursor = "mutated"
    options.timeoutMs = 9
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    renew()
    expect((await pending).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    const urls = wire.fetch.mock.calls.map(([url]) => String(url))
    expect(urls[1]).toBe(urls[0])
    expect(new URL(urls[1]).searchParams.get("cursor")).toBe(" opaque +/= &cursor ")
    expect(new URL(urls[1]).searchParams.get("limit")).toBe("7")
    expect(wire.header(0) === "Bearer synthetic-access-original").toBe(true)
    expect(wire.header(1) === "Bearer synthetic-access-replacement").toBe(true)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it.each([401, 403])(
    "401 → renewal → %s retires synchronously with its safe outcome",
    async (status) => {
      const { list, h, attempt, renew } = await authenticated()
      const clearProtectedData = vi.fn()
      const unsubscribe = h.runtime.subscribeInvalidation(clearProtectedData)
      wire.reply({}, 401)
      wire.reply({}, status)
      const pending = list()
      await flush()
      renew()
      expect(await pending).toEqual({ kind: status === 401 ? "auth-required" : "forbidden" })
      expect(clearProtectedData).toHaveBeenCalledTimes(1)
      expect(h.runtime.getSnapshot().status).toBe(status === 401 ? "expired" : "forbidden")
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      unsubscribe()
    },
  )

  it("accepts a delayed first 401 after another operation advanced the revision, without refreshing twice", async () => {
    const { list, attempt, renew } = await authenticated()
    const delayed = controlledPromise<Response>()
    wire.enqueue(delayed.promise)
    wire.reply({}, 401)
    const a = list({ cursor: "A" })
    const b = list({ cursor: "B" })
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    wire.reply()
    renew()
    expect((await b).kind).toBe("page")
    wire.reply()
    delayed.resolve(jsonResponse({}, 401))
    expect((await a).kind).toBe("page")
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(4)
    expect(wire.header(2) === wire.header(3)).toBe(true)
  })

  it("joins concurrent first-401 handlers into one renewal flight", async () => {
    const { list, attempt, renew } = await authenticated()
    wire.reply({}, 401)
    wire.reply({}, 401)
    const a = list()
    const b = list()
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    wire.reply()
    wire.reply()
    renew()
    expect((await a).kind).toBe("page")
    expect((await b).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(4)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it.each([200, 401, 403])(
    "rejects an obsolete replay %s without invalidating a newer revision",
    async (status) => {
      const { list, h, attempt, renew } = await authenticated()
      const delayed = controlledPromise<Response>()
      wire.reply({}, 401)
      wire.enqueue(delayed.promise)
      const pending = list()
      await flush()
      renew()
      await flush()
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      const newer = h.runtime.credentials.renewRejected((await acquire(h.runtime)).identity)
      renew(attempt, 1, "synthetic-access-newer")
      await newer
      const invalidation = vi.fn()
      const unsubscribe = h.runtime.subscribeInvalidation(invalidation)
      delayed.resolve(jsonResponse(status === 200 ? PAGE : {}, status))
      expect(await pending).toEqual({ kind: "obsolete" })
      expect(invalidation).not.toHaveBeenCalled()
      expect(h.runtime.getSnapshot().status).toBe("authenticated")
      expect((await acquire(h.runtime)).readAccessToken() === "synthetic-access-newer").toBe(true)
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(attempt.refresh).toHaveBeenCalledTimes(2) // second flight was explicitly initiated above
      expect(attempt.dispose).not.toHaveBeenCalled()
      unsubscribe()
    },
  )

  it("gives the initial GET and replay independent, bounded transport deadlines", async () => {
    const { list, advance, attempt, renew } = await authenticated()
    const first = controlledPromise<Response>()
    const replay = controlledPromise<Response>()
    wire.enqueue(first.promise)
    wire.enqueue(replay.promise)
    const pending = list()
    await flush()
    advance(9000)
    first.resolve(jsonResponse({}, 401))
    await flush()
    advance(30_000)
    renew()
    await flush()
    advance(9000)
    replay.resolve(jsonResponse(PAGE))
    expect((await pending).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })
})

describe("A-05 private retry metadata", () => {
  function transient(status: number, hint: string) {
    return new Response("private gateway text", { status, headers: { "Retry-After": hint } })
  }

  it.each([
    [429, "0005", 5000],
    [500, "0", 0],
    [599, "9007199254741", "beyond-range"],
  ] as const)(
    "projects only the normalized sibling field for current HTTP %i",
    async (status, raw, expected) => {
      const { list, attempt } = await authenticated()
      wire.enqueue(transient(status, raw))
      expect(await list()).toStrictEqual({
        kind: "failure",
        error: { kind: "http", status },
        retryAfterMs: expected,
      })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it("forwards the replay's hint without starting another refresh or GET", async () => {
    const { list, renew, attempt } = await authenticated()
    wire.reply({}, 401)
    wire.enqueue(transient(503, "9"))
    const pending = list()
    await flush()
    renew()
    expect(await pending).toStrictEqual({
      kind: "failure",
      error: { kind: "http", status: 503 },
      retryAfterMs: 9000,
    })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("drops a delayed throttling hint from a superseded revision", async () => {
    const { list, h, renew } = await authenticated()
    const delayed = controlledPromise<Response>()
    wire.enqueue(delayed.promise)
    const pending = list()
    await flush()
    const newer = h.runtime.credentials.renewRejected((await acquire(h.runtime)).identity)
    renew()
    await newer
    delayed.resolve(transient(429, "120"))
    expect(await pending).toStrictEqual({ kind: "obsolete" })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
})

describe("authenticated listing with real runtime: forbidden and excluded triggers", () => {
  it("preserves its own current forbidden outcome through synchronous lifecycle invalidation", async () => {
    const { list, h, attempt } = await authenticated()
    const old = await acquire(h.runtime)
    let invalidatedSynchronously = false
    const unsubscribe = h.runtime.subscribeInvalidation(() => {
      invalidatedSynchronously = true
      expect(old.isCurrent()).toBe(false)
    })
    wire.reply({}, 403)
    expect(await list()).toEqual({ kind: "forbidden" })
    expect(invalidatedSynchronously).toBe(true)
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it.each([200, 403])(
    "rejects an obsolete initial %s after revision replacement",
    async (status) => {
      const { list, h, attempt, renew } = await authenticated()
      const delayed = controlledPromise<Response>()
      wire.enqueue(delayed.promise)
      const pending = list()
      await flush()
      const newer = h.runtime.credentials.renewRejected((await acquire(h.runtime)).identity)
      renew()
      await newer
      delayed.resolve(jsonResponse(status === 200 ? PAGE : {}, status))
      expect(await pending).toEqual({ kind: "obsolete" })
      expect(h.runtime.getSnapshot().status).toBe("authenticated")
      expect(attempt.dispose).not.toHaveBeenCalled()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
    },
  )

  it.each([400, 404, 429, 500, 502, 503, 599])(
    "never refreshes/replays HTTP %s",
    async (status) => {
      const { list, attempt } = await authenticated()
      wire.reply({ error: "untrusted gateway detail" }, status)
      expect(await list()).toEqual({ kind: "failure", error: { kind: "http", status } })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it.each(["network", "CORS-hidden", "abort"])(
    "never treats a %s rejection as observable 401",
    async (kind) => {
      const { list, attempt } = await authenticated()
      wire.enqueue(() =>
        Promise.reject(
          kind === "abort"
            ? new DOMException("synthetic abort", "AbortError")
            : new TypeError("synthetic transport detail"),
        ),
      )
      expect(await list()).toEqual({
        kind: "failure",
        error: { kind: kind === "abort" ? "aborted" : "network", status: null },
      })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it.each(["", "not-json", '{"items":[],"nextCursor":42}', '{"items":[{}],"nextCursor":null}'])(
    "fails malformed success safely (%s)",
    async (body) => {
      const { list, attempt } = await authenticated()
      wire.enqueue(new Response(body, { status: 200 }))
      expect(await list()).toEqual({
        kind: "failure",
        error: { kind: "invalid-response", status: null },
      })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )
})

describe("authenticated listing with real runtime: lifecycle and cancellation", () => {
  async function atStage(stage: "acquisition" | "initial" | "renewal" | "replay") {
    const value = await authenticated(stage === "acquisition" ? 60 : 900)
    const delayed = controlledPromise<Response>()
    const controller = new AbortController()
    if (stage === "initial") wire.enqueue(delayed.promise)
    if (stage === "renewal" || stage === "replay") wire.reply({}, 401)
    if (stage === "replay") wire.enqueue(delayed.promise)
    const pending = value.list({ signal: controller.signal })
    await flush()
    if (stage === "replay") {
      value.renew()
      await flush()
    }
    return { ...value, controller, delayed, pending }
  }

  it.each(["acquisition", "initial", "renewal", "replay"] as const)(
    "cancels promptly during %s, independently of late fulfillment/rejection",
    async (stage) => {
      const { pending, controller, delayed, attempt, h, timers } = await atStage(stage)
      const count = wire.fetch.mock.calls.length
      controller.abort()
      expect(await pending).toEqual({ kind: "cancelled" })
      expect(timers.every((timer) => !timer.active)).toBe(true)
      if (stage === "initial" || stage === "replay") {
        expect(wire.fetch.mock.calls.at(-1)![1]?.signal?.aborted).toBe(true)
        delayed.reject(new Error("synthetic late transport rejection"))
      } else {
        expect(attempt.dispose).not.toHaveBeenCalled()
        expect(h.runtime.getSnapshot().status).toBe("refreshing")
        attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
      }
      await flush()
      expect(wire.fetch).toHaveBeenCalledTimes(count)
      expect(attempt.refresh).toHaveBeenCalledTimes(stage === "initial" ? 0 : 1)
    },
  )

  it.each(["acquisition", "initial", "renewal", "replay"] as const)(
    "logout during %s immediately retires work, including late success",
    async (stage) => {
      const { pending, delayed, attempt, h, timers } = await atStage(stage)
      h.runtime.actions.logout()
      expect(await pending).toEqual({ kind: "obsolete" })
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      expect(timers.every((timer) => !timer.active)).toBe(true)
      delayed.resolve(jsonResponse(PAGE))
      if (stage === "acquisition" || stage === "renewal")
        attempt.renewals[0].resolve({ kind: "authenticated", session: h.session() })
      await flush()
      expect(h.runtime.getSnapshot().status).toBe("unauthenticated")
      expect(wire.fetch).toHaveBeenCalledTimes(
        stage === "acquisition" ? 0 : stage === "replay" ? 2 : 1,
      )
      expect(attempt.refresh).toHaveBeenCalledTimes(stage === "initial" ? 0 : 1)
    },
  )

  it.each(["acquisition", "initial", "renewal", "replay"] as const)(
    "new sign-in during %s cannot adopt old results or failures",
    async (stage) => {
      const value = await atStage(stage)
      const { attempt: newer } = await value.signIn(900, true, "synthetic-new-generation", 0, true)
      expect(await value.pending).toEqual({ kind: "obsolete" })
      value.delayed.resolve(jsonResponse(PAGE))
      if (stage === "acquisition" || stage === "renewal")
        value.attempt.renewals[0].resolve(authFailure("refresh-rejected"))
      await flush()
      expect(value.h.runtime.getSnapshot().status).toBe("authenticated")
      expect(
        (await acquire(value.h.runtime)).readAccessToken() === "synthetic-new-generation",
      ).toBe(true)
      expect(newer.dispose).not.toHaveBeenCalled()
      expect(newer.refresh).not.toHaveBeenCalled()
      expect(wire.fetch).toHaveBeenCalledTimes(
        stage === "acquisition" ? 0 : stage === "replay" ? 2 : 1,
      )
    },
  )

  it("cancelling one shared-renewal consumer never disrupts the other", async () => {
    const { list, attempt, renew, h } = await authenticated(60)
    const controller = new AbortController()
    const a = list({ signal: controller.signal })
    const b = list()
    controller.abort()
    expect(await a).toEqual({ kind: "cancelled" })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).not.toHaveBeenCalled()
    wire.reply()
    renew()
    expect((await b).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
  })

  it("cancelling one first-401 waiter never cancels the shared forced renewal", async () => {
    const { list, attempt, renew } = await authenticated()
    const controller = new AbortController()
    wire.reply({}, 401)
    wire.reply({}, 401)
    const a = list({ signal: controller.signal })
    const b = list()
    await flush()
    controller.abort()
    expect(await a).toEqual({ kind: "cancelled" })
    wire.reply()
    renew()
    expect((await b).kind).toBe("page")
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).not.toHaveBeenCalled()
  })

  it.each(["cancel", "logout", "replace-revision", "expire"] as const)(
    "publication fails after completion then %s, with no retained listeners/timers",
    async (event) => {
      const { list, h, attempt, advance, renew, timers } = await authenticated()
      const controller = new AbortController()
      const add = vi.spyOn(controller.signal, "addEventListener")
      const remove = vi.spyOn(controller.signal, "removeEventListener")
      wire.reply()
      const result = await list({ signal: controller.signal })
      if (result.kind !== "page") throw new Error("Expected guarded page")
      expect(readStudentsPageForPublication(result)).toEqual(PAGE)
      expect(add).toHaveBeenCalledTimes(1)
      expect(remove).toHaveBeenCalledTimes(1)
      expect(timers.every((timer) => !timer.active)).toBe(true)
      if (event === "cancel") controller.abort()
      else if (event === "logout") h.runtime.actions.logout()
      else if (event === "expire") advance(840_000, false)
      else {
        const newer = h.runtime.credentials.renewRejected((await acquire(h.runtime)).identity)
        renew()
        await newer
      }
      expect(readStudentsPageForPublication(result)).toBeNull()
      expect(readStudentsPageForPublication(result)).toBeNull()
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).toHaveBeenCalledTimes(event === "replace-revision" ? 1 : 0)
    },
  )

  it("a completed page cannot publish after replacement sign-in", async () => {
    const value = await authenticated()
    wire.reply()
    const page = await value.list()
    await value.signIn()
    if (page.kind !== "page") throw new Error("Expected guarded page")
    expect(readStudentsPageForPublication(page)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("rejects cancellation between transport completion and adapter consumption", async () => {
    const { list, attempt } = await authenticated()
    const delayed = controlledPromise<Response>()
    const controller = new AbortController()
    wire.enqueue(delayed.promise)
    const pending = list({ signal: controller.signal })
    await flush()
    delayed.resolve(jsonResponse(PAGE))
    controller.abort()
    expect(await pending).toEqual({ kind: "cancelled" })
    await flush()
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
})

describe("authenticated listing with real runtime: refresh recovery", () => {
  it.each(["acquisition", "401"] as const)(
    "all joined %s callers stop on transient failure, with no sequential reacquisition",
    async (source) => {
      const { list, attempt, h } = await authenticated(source === "acquisition" ? 60 : 900)
      if (source === "401") {
        wire.reply({}, 401)
        wire.reply({}, 401)
      }
      const a = list()
      const b = list()
      await flush()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
      expect(await a).toEqual({ kind: "auth-recovery-required" })
      expect(await b).toEqual({ kind: "auth-recovery-required" })
      expect(await list()).toEqual({ kind: "auth-recovery-required" })
      expect(h.runtime.getSnapshot().status).toBe("recoverable-failure")
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(source === "401" ? 2 : 0)
      expect(attempt.dispose).not.toHaveBeenCalled()
    },
  )

  it("latches transient failure for a delayed concurrent 401, even after explicit recovery succeeds", async () => {
    const { list, attempt, h, renew } = await authenticated()
    const late = controlledPromise<Response>()
    wire.reply({}, 401)
    wire.enqueue(late.promise)
    const a = list()
    const b = list()
    await flush()
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    expect(await a).toEqual({ kind: "auth-recovery-required" })
    expect(await b).toEqual({ kind: "auth-recovery-required" })
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    const explicit = h.runtime.actions.retryRefresh()
    renew(attempt, 1)
    await explicit
    late.resolve(jsonResponse({}, 401))
    await flush()
    expect(attempt.refresh).toHaveBeenCalledTimes(2) // only the explicit recovery added a flight
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
  })

  it.each(["rejected", "timeout", "too-short", "late-deadline"] as const)(
    "terminal renewal %s requires fresh sign-in without replay",
    async (kind) => {
      const { list, h, attempt, advance } = await authenticated()
      wire.reply({}, 401)
      const pending = list()
      await flush()
      if (kind === "timeout") advance(AUTH_TIMING.refreshMs)
      else if (kind === "rejected") attempt.renewals[0].resolve(authFailure("refresh-rejected"))
      else {
        if (kind === "late-deadline") advance(AUTH_TIMING.refreshMs, false)
        attempt.renewals[0].resolve({
          kind: "authenticated",
          session: attempt.own(h.session(kind === "too-short" ? 60 : 900)),
        })
      }
      expect(await pending).toEqual({ kind: "auth-required" })
      expect(h.runtime.getSnapshot()).toMatchObject({
        status: "expired",
        recovery: "fresh-sign-in",
      })
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(await list()).toEqual({ kind: "auth-required" })
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )
})

describe("authenticated listing with real transport: status/body/deadline races", () => {
  it("settles a transport deadline promptly even when fetch ignores abort", async () => {
    const { list, attempt, advance, timers } = await authenticated()
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    const pending = list()
    await flush()
    advance(DEFAULT_TIMEOUT_MS)
    expect(await pending).toEqual({ kind: "failure", error: { kind: "timeout", status: null } })
    expect(wire.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(timers.every((timer) => !timer.active)).toBe(true)
    late.reject(new Error("synthetic late fetch failure"))
    await flush()
    expect(vi.getTimerCount()).toBe(0)
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it.each([401, 403].flatMap((status) => ["abort", "timeout"].map((event) => ({ status, event }))))(
    "$event beats a replay $status body without further refresh/invalidation",
    async ({ status, event }) => {
      const { list, h, attempt, renew, advance } = await authenticated()
      const body = controlledPromise<string>()
      const controller = new AbortController()
      wire.reply({}, 401)
      wire.enqueue(bodyResponse(status, body.promise))
      const pending = list({ signal: controller.signal })
      await flush()
      renew()
      await flush()
      if (event === "abort") controller.abort()
      else advance(DEFAULT_TIMEOUT_MS)
      expect(await pending).toEqual(
        event === "abort"
          ? { kind: "cancelled" }
          : { kind: "failure", error: { kind: "timeout", status: null } },
      )
      body.reject(new DOMException("synthetic replay body abort", "AbortError"))
      await flush()
      expect(h.runtime.getSnapshot().status).toBe("authenticated")
      expect(attempt.dispose).not.toHaveBeenCalled()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(wire.fetch).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it.each(
    [401, 403].flatMap((status) =>
      ["empty", "malformed", "unreadable"].map((body) => ({ status, body })),
    ),
  )("keeps observable $status with $body body before deadline", async ({ status, body }) => {
    const { list, attempt, renew } = await authenticated()
    wire.enqueue(
      body === "unreadable"
        ? bodyResponse(status, Promise.reject(new Error("synthetic stream failure")))
        : new Response(body === "empty" ? "" : "not JSON", { status }),
    )
    const pending = list()
    await flush()
    if (status === 401) {
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      wire.reply()
      renew()
      expect((await pending).kind).toBe("page")
    } else {
      expect(await pending).toEqual({ kind: "forbidden" })
      expect(attempt.refresh).not.toHaveBeenCalled()
    }
    expect(wire.fetch).toHaveBeenCalledTimes(status === 401 ? 2 : 1)
  })

  it.each(
    [401, 403].flatMap((status) =>
      ["abort", "timeout", "delayed-timer"].map((event) => ({ status, event })),
    ),
  )("$event beats late $status while reading error body", async ({ status, event }) => {
    const { list, h, attempt, advance, timers } = await authenticated()
    const body = controlledPromise<string>()
    const controller = new AbortController()
    wire.enqueue(bodyResponse(status, body.promise))
    const pending = list({ signal: controller.signal })
    await flush()
    if (event === "abort") controller.abort()
    else advance(DEFAULT_TIMEOUT_MS, event !== "delayed-timer")
    if (event !== "delayed-timer")
      expect(await pending).toEqual(
        event === "abort"
          ? { kind: "cancelled" }
          : { kind: "failure", error: { kind: "timeout", status: null } },
      )
    body.reject(new DOMException("synthetic body read abort", "AbortError"))
    expect(await pending).toEqual(
      event === "abort"
        ? { kind: "cancelled" }
        : { kind: "failure", error: { kind: "timeout", status: null } },
    )
    await flush()
    expect(timers.every((timer) => !timer.active)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(attempt.dispose).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it.each([200, 401, 403])(
    "elapsed deadline beats a late %s with suspended timer delivery",
    async (status) => {
      const { list, attempt, advance, timers } = await authenticated()
      const delayed = controlledPromise<Response>()
      wire.enqueue(delayed.promise)
      const pending = list()
      await flush()
      const oldTimer = timers.at(-1)!
      advance(DEFAULT_TIMEOUT_MS, false)
      delayed.resolve(jsonResponse(status === 200 ? PAGE : {}, status))
      expect(await pending).toEqual({ kind: "failure", error: { kind: "timeout", status: null } })
      expect(attempt.refresh).not.toHaveBeenCalled()
      expect(attempt.dispose).not.toHaveBeenCalled()
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(oldTimer.active).toBe(false)
    },
  )

  it("a stopped old deadline cannot abort or clean up a newer operation", async () => {
    const { list, advance, timers, attempt } = await authenticated()
    wire.reply()
    expect((await list()).kind).toBe("page")
    const oldTimer = timers[0]
    const delayed = controlledPromise<Response>()
    wire.enqueue(delayed.promise)
    const pending = list()
    await flush()
    advance(1000)
    oldTimer.callback()
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(false)
    delayed.resolve(jsonResponse(PAGE))
    expect((await pending).kind).toBe("page")
    expect(timers.every((timer) => !timer.active)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("monotonic time still bounds a GET when the wall clock moves backward", async () => {
    const { list, h, advance, attempt } = await authenticated()
    const delayed = controlledPromise<Response>()
    wire.enqueue(delayed.promise)
    const pending = list()
    await flush()
    h.moveWall(-3_600_000)
    advance(DEFAULT_TIMEOUT_MS, false)
    delayed.resolve(jsonResponse({}, 401))
    expect(await pending).toEqual({ kind: "failure", error: { kind: "timeout", status: null } })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })
})

describe("authenticated listing data boundary", () => {
  it("projects exactly four fields, preserves opaque cursors, and serializes no protected payload", async () => {
    const { list, attempt } = await authenticated()
    wire.reply({
      items: [{ ...STUDENT, extra: "never expose", accessToken: "untrusted-field" }],
      nextCursor: PAGE.nextCursor,
      raw: "never expose",
    })
    const result = await list()
    if (result.kind !== "page") throw new Error("Expected guarded page")
    const page = readStudentsPageForPublication(result)!
    expect(page).toEqual(PAGE)
    expect(Object.keys(page.items[0]).sort()).toEqual([
      "createdAt",
      "fullName",
      "group",
      "studentId",
    ])
    expect(Object.isFrozen(page)).toBe(true)
    expect(Object.isFrozen(page.items)).toBe(true)
    expect(Object.isFrozen(page.items[0])).toBe(true)
    expect(Object.keys(result)).toEqual(["kind"])
    expect(JSON.stringify(result)).toBe('"[GuardedStudentsPage]"')
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it.each([null, "", "opaque +/= &cursor"])(
    "accepts empty pages with nextCursor %s without fetching more",
    async (nextCursor) => {
      const { list, attempt } = await authenticated()
      wire.reply({ items: [], nextCursor })
      const result = await list()
      if (result.kind !== "page") throw new Error("Expected guarded page")
      expect(readStudentsPageForPublication(result)).toEqual({ items: [], nextCursor })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )
})
