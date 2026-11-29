import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createStudentListingController,
  STUDENTS_PAGE_SIZE,
} from "@/lib/students/listing-controller"
import {
  readStudentsPageForPublication,
  type AuthenticatedStudentsResult,
  type GuardedStudentsPage,
} from "@/lib/api/authenticated-students"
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
let values: { dispose(): void; h: ReturnType<typeof listingHarness>["h"] }[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  guards = installAuthGuards()
  wire = listingWire()
  values = []
})
afterEach(async () => {
  for (const value of values) {
    value.dispose()
    value.h.runtime.destroy()
  }
  await flush()
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function harness(
  overrides: NonNullable<Parameters<typeof createStudentListingController>[0]> = {},
) {
  const source = listingHarness()
  const list = vi.fn(source.list)
  const readPage = vi.fn(readStudentsPageForPublication)
  const getRuntime = vi.fn(() => source.h.runtime)
  const controller = createStudentListingController({
    getRuntime,
    list,
    readPage,
    random: () => 0,
    ...overrides,
  })
  const cleanups: (() => void)[] = []
  const value = {
    ...source,
    controller,
    list,
    readPage,
    getRuntime,
    adapterList: source.list,
    activate() {
      const off = controller.activate()
      cleanups.push(off)
      return off
    },
    dispose() {
      for (const off of cleanups) off()
    },
  }
  values.push(value)
  return value
}

async function authenticated(remaining = 900, teacherHint = true) {
  const value = harness()
  const session = await value.signIn(remaining, teacherHint)
  return { ...value, ...session }
}

async function ready(nextCursor: string | null = PAGE.nextCursor) {
  const value = await authenticated()
  wire.reply({ items: [STUDENT], nextCursor })
  value.activate()
  await flush()
  expect(value.controller.getSnapshot().status).toBe("ready")
  return value
}

function requestedCursor(index = 0) {
  return new URL(String(wire.fetch.mock.calls[index][0])).searchParams.get("cursor")
}

function createAdapterCall(
  value: Pick<ReturnType<typeof harness>, "adapterList">,
  options?: Parameters<ReturnType<typeof harness>["adapterList"]>[0],
) {
  return value.adapterList(options)
}

describe("A-05 controller admission", () => {
  async function setup(sample = 0) {
    let elapsed = 0
    const random = vi.fn(() => sample)
    const timers: { delay: number; fire(): void; cancel: ReturnType<typeof vi.fn> }[] = []
    const value = harness({
      monotonicNow: () => elapsed,
      random,
      schedule: (fire, delay) => {
        const cancel = vi.fn()
        timers.push({ delay, fire, cancel })
        return cancel
      },
    })
    const { attempt } = await value.signIn()
    const actions = value.controller.actions
    const tick = (ms: number, fire = true) => {
      elapsed += ms
      if (fire) timers.at(-1)?.fire()
    }
    function fail(
      kind: "network" | "timeout" | "http",
      status: number | null,
      hint?: number | "beyond-range",
    ) {
      value.list.mockResolvedValueOnce({
        kind: "failure",
        error: { kind, status },
        retryAfterMs: hint,
      })
    }
    const ordinaryActions = () => {
      actions.restart()
      actions.loadInitial()
      actions.loadMore()
    }
    return {
      ...value,
      random,
      timers,
      tick,
      actions,
      fail,
      ordinaryActions,
      attempt,
      view: value.controller.getSnapshot,
    }
  }

  async function beforeChargedRetry(slot: 1 | 3) {
    const v = await setup()
    wire.reply(PAGE)
    v.activate()
    await flush()
    wire.reply({}, 503)
    v.actions.loadMore()
    await flush()
    for (let i = 1; i < slot; i++) {
      v.tick(1000 * 2 ** (i - 1))
      wire.reply({}, 503)
      v.actions.retry()
      await flush()
    }
    v.tick(1000 * 2 ** (slot - 1))
    return v
  }

  async function expectFinalRecovery(v: Awaited<ReturnType<typeof setup>>) {
    const count = wire.fetch.mock.calls.length
    expect(v.view()).toMatchObject({ retryPhase: "exhausted-wait", retryable: false })
    v.tick(7999)
    v.ordinaryActions()
    v.actions.retry()
    expect(v.list).toHaveBeenCalledTimes(count)
    v.tick(1)
    expect(v.view()).toMatchObject({ retryPhase: "restart-ready", retryable: false })
    v.actions.retry()
    v.actions.loadInitial()
    v.actions.loadMore()
    expect(v.list).toHaveBeenCalledTimes(count)
    wire.reply({}, 503)
    v.actions.restart()
    v.actions.restart()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(count + 1)
    expect(requestedCursor(count)).toBeNull()
    expect(v.view().retryPhase).toBe("waiting")
    expect(v.timers.at(-1)?.delay).toBe(1000)
    // All three reservations are available to the new sequence.
    for (const delay of [1000, 2000, 4000]) {
      v.tick(delay)
      wire.reply({}, 503)
      v.actions.retry()
      await flush()
    }
    expect(wire.fetch).toHaveBeenCalledTimes(count + 4)
    expect(v.view().retryPhase).toBe("exhausted-wait")
  }

  it.each([400, 200])("F1: nonretryable status %i settles the third retry", async (status) => {
    const v = await beforeChargedRetry(3)
    wire.reply({}, status) // Empty object on success is an invalid list response.
    v.actions.retry()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(5)
    expect(v.view()).toMatchObject({
      error: status === 400 ? { kind: "http", status } : { kind: "invalid-response" },
      rows: [expect.objectContaining({ fullName: STUDENT.fullName })],
    })
    await expectFinalRecovery(v)
  })

  it.each([400, 200])("F3: nonretryable status %i stops the first retry", async (status) => {
    const v = await beforeChargedRetry(1)
    wire.reply({}, status)
    v.actions.retry()
    await flush()
    expect(v.view()).not.toHaveProperty("retryPhase")
    expect(v.view()).toMatchObject({
      status: "error",
      retryable: false,
      error: status === 400 ? { kind: "http", status } : { kind: "invalid-response" },
    })
    v.actions.retry()
    v.actions.loadMore()
    v.actions.loadInitial()
    expect(v.list).toHaveBeenCalledTimes(3)
    wire.reply()
    v.actions.restart()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(4)
    expect(requestedCursor(3)).toBeNull()
  })

  async function rejectRetryPage(slot: 1 | 3, cause: "unusable" | "exception") {
    const v = await beforeChargedRetry(slot)
    const published: string[] = []
    v.controller.subscribe(() => published.push(...v.view().rows.map((row) => row.fullName)))
    let ticketWasUsable = false
    v.readPage.mockImplementationOnce((ticket) => {
      ticketWasUsable = readStudentsPageForPublication(ticket) !== null
      if (cause === "exception") throw new Error("synthetic validator failure")
      v.advance(840_000, false) // Same owner, safety window only; no expiry epoch.
      return readStudentsPageForPublication(ticket)
    })
    wire.reply({ items: [{ ...STUDENT, fullName: "Rejected row" }], nextCursor: "rejected cursor" })
    v.actions.retry()
    await flush()
    expect(ticketWasUsable).toBe(true)
    expect(published).not.toContain("Rejected row")
    expect(v.view()).toMatchObject({ rows: [], hasMore: false })
    return v
  }

  it.each(["unusable", "exception"] as const)("F2: %s ticket on the third retry", async (cause) => {
    const v = await rejectRetryPage(3, cause)
    if (cause === "unusable") {
      // Benign credential replacement must not erase or satisfy the listing restriction.
      const renewal = v.h.runtime.actions.retryRefresh()
      v.renew()
      await renewal
    }
    expect(wire.fetch).toHaveBeenCalledTimes(5)
    await expectFinalRecovery(v)
  })

  it("F2: rejected earlier ticket keeps the next cursorless retry charged", async () => {
    const v = await rejectRetryPage(1, "exception")
    expect(v.view().retryPhase).toBe("waiting")
    v.tick(1999)
    v.ordinaryActions()
    v.actions.retry()
    expect(v.list).toHaveBeenCalledTimes(3)
    v.tick(1)
    v.ordinaryActions()
    expect(v.list).toHaveBeenCalledTimes(3)
    wire.reply({}, 503)
    v.actions.retry()
    await flush()
    expect(requestedCursor(3)).toBeNull()
    expect(v.timers.at(-1)?.delay).toBe(4000)
    v.tick(4000)
    wire.reply({}, 503)
    v.actions.retry()
    await flush()
    expect(requestedCursor(4)).toBeNull()
    expect(v.view().retryPhase).toBe("exhausted-wait")
    const wake = v.timers.at(-1)!
    v.h.runtime.actions.logout()
    const retired = v.view()
    v.tick(8000, false)
    wake.fire()
    expect(v.view()).toBe(retired)
    expect(wire.fetch).toHaveBeenCalledTimes(5)
  })

  it.each([0, 0.999999])(
    "bounds mixed failures and admits only a fresh scan after exhaustion (random %s)",
    async (sample) => {
      const v = await setup(sample)
      wire.reply(PAGE)
      v.activate()
      await flush()
      const rows = v.view().rows
      v.fail("network", null)
      v.actions.loadMore()
      await flush()
      for (const [index, base] of [1000, 2000, 4000].entries()) {
        const wait = base + (sample ? base / 4 : 0)
        expect(v.timers.at(-1)?.delay).toBe(wait)
        v.tick(wait - 1, false)
        vi.setSystemTime(Date.now() + (index % 2 ? -1 : 1) * 86_400_000)
        v.actions.retry()
        v.ordinaryActions()
        expect(v.list).toHaveBeenCalledTimes(2 + index)
        expect(v.view().rows).toBe(rows)
        expect(v.view().retryPhase).toBe("waiting")
        v.tick(1, index !== 1) // Second eligibility timer is late: dispatch must check elapsed time.
        v.ordinaryActions()
        if (index === 0) v.fail("timeout", null)
        else v.fail("http", index === 1 ? 429 : 503, index === 2 ? 12_000 : 0)
        v.actions.retry()
        v.actions.retry()
        await flush()
        expect(v.list).toHaveBeenCalledTimes(3 + index)
        expect(v.list.mock.calls.at(-1)?.[0]).toMatchObject({ limit: 20, cursor: PAGE.nextCursor })
      }
      expect(v.view().retryPhase).toBe("exhausted-wait")
      v.tick(11_999)
      v.ordinaryActions()
      v.actions.retry()
      expect(v.list).toHaveBeenCalledTimes(5)
      v.tick(1)
      expect(v.view().retryPhase).toBe("restart-ready")
      v.actions.retry()
      v.actions.loadMore()
      v.actions.loadInitial()
      expect(v.view().rows).toBe(rows)
      expect(v.list).toHaveBeenCalledTimes(5)
      expect(v.random).toHaveBeenCalledTimes(3)
      v.fail("network", null)
      v.actions.restart()
      v.actions.restart()
      await flush()
      expect(v.list).toHaveBeenCalledTimes(6)
      expect(v.list.mock.calls.at(-1)?.[0]).not.toHaveProperty("cursor")
      expect(v.view().rows).toEqual([])
      expect(v.timers.at(-1)?.delay).toBe(sample ? 1250 : 1000)
      expect(v.attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it.each([500, 1000, 12_000])(
    "honors the larger wait and resets only after guarded publication (server %i)",
    async (server) => {
      const v = await setup()
      v.fail("http", 429, server)
      v.activate()
      await flush()
      const wait = Math.max(1000, server)
      expect(v.view()).toEqual({
        status: "error",
        rows: [],
        hasMore: false,
        error: { kind: "http", status: 429 },
        retryPhase: "waiting",
        retryable: false,
      })
      v.tick(wait - 1)
      v.actions.retry()
      expect(v.list).toHaveBeenCalledTimes(1)
      v.tick(1)
      expect(v.view().retryPhase).toBe("retry-ready")
      expect(v.list).toHaveBeenCalledTimes(1)
      wire.reply({ items: [], nextCursor: " opaque + next " })
      v.controller.subscribe(() => {
        if (v.view().status === "loading-initial") {
          v.actions.retry()
          v.actions.restart()
        }
      })
      v.actions.retry()
      await flush()
      expect(v.view().status).toBe("empty-more")
      expect(requestedCursor()).toBeNull()
      v.fail("http", 503)
      v.actions.loadMore()
      await flush()
      expect(v.list).toHaveBeenCalledTimes(3)
      expect(v.list.mock.calls[2][0]).toMatchObject({ cursor: " opaque + next ", limit: 20 })
      expect(v.timers.at(-1)?.delay).toBe(1000)
    },
  )

  it("caps each native timer chunk, rechecks elapsed time and ignores retired callbacks", async () => {
    const v = await setup()
    const max = 2147483647
    v.fail("http", 503, 2 * max + 7)
    const off = v.activate()
    await flush()
    expect(v.timers[0]?.delay).toBe(max)
    v.tick(max)
    expect(v.timers[1]?.delay).toBe(max)
    v.tick(max)
    expect(v.timers[2]?.delay).toBe(7)
    v.tick(6)
    expect(v.timers[3]?.delay).toBe(1)
    v.actions.retry()
    expect(v.list).toHaveBeenCalledTimes(1)
    v.tick(1)
    expect(v.view().retryPhase).toBe("retry-ready")
    expect(v.random).toHaveBeenCalledTimes(1)
    off()
    v.fail("network", null)
    v.activate()
    await flush()
    const current = v.view()
    for (const timer of v.timers.slice(0, 4)) timer.fire()
    expect(v.view()).toBe(current)
    expect(v.timers).toHaveLength(5)
    expect(v.list).toHaveBeenCalledTimes(2)
  })

  it("cancellation consumes the reservation; stale failures and benign auth renewal cannot reset it", async () => {
    const v = await setup()
    v.fail("http", 503)
    v.activate()
    await flush()
    v.tick(1000)
    const pending = controlledPromise<AuthenticatedStudentsResult>()
    v.list.mockImplementationOnce(() => pending.promise)
    v.actions.retry()
    v.actions.cancel()
    const refresh = v.h.runtime.actions.retryRefresh()
    v.renew()
    await refresh
    v.ordinaryActions()
    expect(v.list).toHaveBeenCalledTimes(2)
    pending.resolve({
      kind: "failure",
      error: { kind: "http", status: 429 },
      retryAfterMs: "beyond-range",
    })
    await flush()
    v.fail("network", null)
    v.actions.retry()
    await flush()
    expect(v.list).toHaveBeenCalledTimes(3)
    expect(v.timers.at(-1)?.delay).toBe(4000)
    expect(v.random).toHaveBeenCalledTimes(2)
  })

  it.each(["expiry", "recovery-failure"] as const)(
    "preserves only the server floor at same-owner %s",
    async (boundary) => {
      const v = await setup()
      wire.reply(PAGE)
      v.activate()
      await flush()
      v.fail("http", 503, 750) // local wait is longer; only the server remainder survives.
      v.actions.loadMore()
      await flush()
      const oldTimer = v.timers[0]
      v.tick(250, false)
      if (boundary === "expiry") v.advance(900_000)
      else {
        const flight = v.h.runtime.actions.retryRefresh()
        v.attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
        await flight
      }
      expect(v.view()).toEqual({ status: "auth-recovery-required", rows: [], hasMore: false })
      expect(oldTimer.cancel).toHaveBeenCalled()
      v.actions.retryRenewal()
      v.renew(v.attempt, boundary === "expiry" ? 0 : 1)
      await flush()
      expect(v.view()).toEqual({
        status: "idle",
        rows: [],
        hasMore: false,
        retryPhase: "renewed-but-waiting",
      })
      const snapshot = v.view()
      oldTimer.fire()
      expect(v.view()).toBe(snapshot)
      v.activate()
      v.tick(499, false)
      v.ordinaryActions()
      v.actions.retry()
      expect(v.list).toHaveBeenCalledTimes(2)
      v.tick(1)
      expect(v.view().retryPhase).toBe("explicit-initial-load-ready")
      expect(v.list).toHaveBeenCalledTimes(2)
      v.actions.restart()
      expect(v.list).toHaveBeenCalledTimes(2)
      v.fail("network", null)
      v.actions.loadInitial()
      await flush()
      expect(v.list.mock.calls.at(-1)?.[0]).not.toHaveProperty("cursor")
      expect(v.timers.at(-1)?.delay).toBe(1000)
    },
  )

  it.each(["logout", "replacement", "forbidden", "unmount"] as const)(
    "extended waits survive renewal but are retired on %s",
    async (retire) => {
      const v = await setup()
      v.fail("http", 429, "beyond-range")
      const off = v.activate()
      await flush()
      expect(v.view().retryPhase).toBe("extended-wait")
      expect(v.timers).toHaveLength(0)
      v.advance(900_000)
      v.actions.retryRenewal()
      v.renew()
      await flush()
      expect(v.view()).toEqual({
        status: "idle",
        rows: [],
        hasMore: false,
        retryPhase: "extended-wait",
      })
      v.ordinaryActions()
      v.actions.retry()
      expect(v.list).toHaveBeenCalledTimes(1)
      if (retire === "unmount") off()
      else {
        if (retire === "logout") v.h.runtime.actions.logout()
        if (retire === "forbidden") {
          v.h.runtime.credentials.invalidateIfCurrent(
            (await acquire(v.h.runtime)).identity,
            "forbidden",
          )
          expect(v.view().status).toBe("forbidden")
        }
        await v.signIn()
      }
      wire.reply({ items: [], nextCursor: null })
      if (retire === "unmount") v.activate()
      else v.actions.loadInitial()
      await flush()
      expect(v.view().status).toBe("empty")
      expect(v.list).toHaveBeenCalledTimes(2)
    },
  )

  it("charges 401 then replayed 503 as one logical attempt", async () => {
    const v = await setup()
    v.fail("network", null)
    v.activate()
    await flush()
    v.tick(1000)
    wire.reply({}, 401)
    wire.reply({}, 503)
    v.actions.retry()
    await flush()
    v.renew()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(v.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(v.list).toHaveBeenCalledTimes(2)
    expect(v.timers.at(-1)?.delay).toBe(2000)
  })
})

describe("listing controller pure store and safe interface", () => {
  it("constructs and reads deterministic server snapshots without browser/auth work", () => {
    const getRuntime = vi.fn()
    const list = vi.fn()
    vi.stubGlobal("window", undefined)
    const a = createStudentListingController({ getRuntime, list })
    const b = createStudentListingController({ getRuntime, list })
    expect(a.getServerSnapshot()).toBe(b.getServerSnapshot())
    expect(a.getSnapshot()).toBe(a.getServerSnapshot())
    expect(a.getServerSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    a.subscribe(vi.fn())()
    a.activate()()
    for (const action of Object.values(a.actions)) expect(action()).toBeUndefined()
    expect(getRuntime).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("publishes a real guarded page using exactly limit 20 and no initial cursor", async () => {
    const { controller, readPage, list, attempt } = await ready()
    const snapshot = controller.getSnapshot()
    expect(snapshot.rows).toEqual([{ rowKey: "row-1", ...STUDENT }])
    expect(snapshot.hasMore).toBe(true)
    expect(readPage).toHaveBeenCalledTimes(1)
    expect(STUDENTS_PAGE_SIZE).toBe(20)
    expect(list.mock.calls[0][0]?.limit).toBe(20)
    expect(list.mock.calls[0][0]).not.toHaveProperty("cursor")
    expect(new URL(String(wire.fetch.mock.calls[0][0])).searchParams.get("limit")).toBe("20")
    expect(requestedCursor()).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("retains immutable snapshot/action references until view contents change", async () => {
    const value = await ready(null)
    const snapshot = value.controller.getSnapshot()
    const actions = value.controller.actions
    const listener = vi.fn()
    const off = value.controller.subscribe(listener)
    actions.loadInitial()
    actions.loadMore()
    actions.retry()
    actions.cancel()
    actions.retryRenewal()
    expect(value.controller.getSnapshot()).toBe(snapshot)
    expect(value.controller.actions).toBe(actions)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.rows)).toBe(true)
    expect(Object.isFrozen(snapshot.rows[0])).toBe(true)
    expect(Object.isFrozen(actions)).toBe(true)
    expect(listener).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    off()
  })

  it("exposes projected rows and safe actions, not cursors, tickets, runtime or credentials", async () => {
    const { controller } = await ready()
    expect(Object.keys(controller.actions).sort()).toEqual([
      "cancel",
      "loadInitial",
      "loadMore",
      "restart",
      "retry",
      "retryRenewal",
    ])
    const snapshot = controller.getSnapshot()
    expect(Object.keys(snapshot).sort()).toEqual(["hasMore", "rows", "status"])
    expect(Object.keys(snapshot.rows[0]).sort()).toEqual([
      "createdAt",
      "fullName",
      "group",
      "rowKey",
      "studentId",
    ])
    const serialized = JSON.stringify({ snapshot, actions: controller.actions })
    for (const value of [
      PAGE.nextCursor,
      "synthetic-access-original",
      "CredentialIdentity",
      "GuardedStudentsPage",
      "teacherHint",
      "runtime",
      "revision",
      "generation",
    ])
      expect(serialized.includes(value)).toBe(false)
  })

  it("does not load while unauthenticated or automatically load after a new sign-in", async () => {
    const value = harness()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("unauthenticated")
    for (const action of Object.values(value.controller.actions)) action()
    await flush()
    expect(wire.fetch).not.toHaveBeenCalled()
    await value.signIn()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("idle")
    expect(wire.fetch).not.toHaveBeenCalled()
    wire.reply()
    value.controller.actions.loadInitial()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("does not authorize or deny through teacherHint", async () => {
    const value = await authenticated(900, false)
    wire.reply()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })
})

describe("listing controller pagination", () => {
  it("appends pages atomically, forwarding exact opaque cursors without automatically fetching all", async () => {
    const { controller, list } = await ready(" cursor+/= &unchanged ")
    const original = controller.getSnapshot()
    const delayed = controlledPromise<Response>()
    wire.enqueue(delayed.promise)
    controller.actions.loadMore()
    expect(controller.getSnapshot()).toMatchObject({
      status: "loading-more",
      rows: original.rows,
      hasMore: true,
    })
    expect(controller.getSnapshot().rows).toBe(original.rows)
    await flush()
    expect(requestedCursor(1)).toBe(" cursor+/= &unchanged ")
    delayed.resolve(
      jsonResponse({ items: [{ ...STUDENT, fullName: "Second" }], nextCursor: "another" }),
    )
    await flush()
    expect(controller.getSnapshot().rows).toHaveLength(2)
    expect(controller.getSnapshot().rows[0]).toBe(original.rows[0])
    expect(original.rows).toHaveLength(1)
    expect(controller.getSnapshot().hasMore).toBe(true)
    expect(list).toHaveBeenCalledTimes(2)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it.each([null, "nonterminal", ""])(
    "handles an empty first page with cursor %s",
    async (nextCursor) => {
      const value = await authenticated()
      wire.reply({ items: [], nextCursor })
      value.activate()
      await flush()
      expect(value.controller.getSnapshot()).toEqual({
        status: nextCursor === null ? "empty" : "empty-more",
        rows: [],
        hasMore: nextCursor !== null,
      })
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      if (nextCursor === null) {
        value.controller.actions.loadMore()
        expect(value.list).toHaveBeenCalledTimes(1)
      }
    },
  )

  it("accepts empty intermediate and terminal pages without erasing previously accepted records", async () => {
    const { controller } = await ready("one")
    const row = controller.getSnapshot().rows[0]
    wire.reply({ items: [], nextCursor: "two" })
    controller.actions.loadMore()
    await flush()
    expect(controller.getSnapshot().rows).toEqual([row])
    expect(controller.getSnapshot().hasMore).toBe(true)
    wire.reply({ items: [], nextCursor: null })
    controller.actions.loadMore()
    await flush()
    expect(controller.getSnapshot()).toEqual({ status: "ready", rows: [row], hasMore: false })
    controller.actions.loadMore()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(requestedCursor(1)).toBe("one")
    expect(requestedCursor(2)).toBe("two")
  })

  it("an entirely empty scan becomes terminal empty only after null", async () => {
    const value = await authenticated()
    wire.reply({ items: [], nextCursor: "continue" })
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("empty-more")
    wire.reply({ items: [], nextCursor: null })
    value.controller.actions.loadMore()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("empty")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("prevents duplicate activation, initial and Load more actions synchronously", async () => {
    const value = await authenticated()
    const first = controlledPromise<Response>()
    wire.enqueue(first.promise)
    value.activate()
    value.activate()
    value.controller.actions.loadInitial()
    value.controller.actions.loadInitial()
    value.controller.actions.loadMore()
    await flush()
    expect(value.list).toHaveBeenCalledTimes(1)
    first.resolve(jsonResponse(PAGE))
    await flush()
    const more = controlledPromise<Response>()
    wire.enqueue(more.promise)
    value.controller.actions.loadMore()
    value.controller.actions.loadMore()
    value.controller.actions.retry()
    await flush()
    expect(value.list).toHaveBeenCalledTimes(2)
    more.resolve(jsonResponse({ items: [], nextCursor: null }))
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("preserves a failed incremental page's rows/cursor and retries only explicitly with identical parameters", async () => {
    const value = await ready(" opaque +/= &same ")
    const rows = value.controller.getSnapshot().rows
    wire.reply({}, 503)
    value.controller.actions.loadMore()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "error",
      rows,
      hasMore: true,
      error: { kind: "http", status: 503 },
      retryPhase: "waiting",
      retryable: false,
    })
    value.controller.actions.loadInitial()
    value.controller.actions.loadMore()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    wire.reply({ items: [], nextCursor: null })
    vi.advanceTimersByTime(1000)
    value.controller.actions.retry()
    value.controller.actions.retry()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "ready", rows, hasMore: false })
    expect(requestedCursor(1)).toBe(" opaque +/= &same ")
    expect(String(wire.fetch.mock.calls[2][0])).toBe(String(wire.fetch.mock.calls[1][0]))
    expect(wire.fetch).toHaveBeenCalledTimes(3)
  })

  it("keeps duplicate student IDs and names with distinct stable row-instance keys", async () => {
    const { controller } = await ready("next")
    const first = controller.getSnapshot().rows[0]
    wire.reply({ items: [STUDENT, STUDENT], nextCursor: null })
    controller.actions.loadMore()
    await flush()
    const rows = controller.getSnapshot().rows
    expect(rows).toHaveLength(3)
    expect(rows.every((row) => row.studentId === STUDENT.studentId)).toBe(true)
    expect(new Set(rows.map((row) => row.rowKey)).size).toBe(3)
    expect(rows[0]).toBe(first)
    expect(rows.map((row) => row.rowKey)).toEqual(["row-1", "row-2", "row-3"])
  })

  it("restart clears pagination, cancels pending work and issues a new first page", async () => {
    const value = await ready("old-cursor")
    const old = controlledPromise<Response>()
    wire.enqueue(old.promise)
    value.controller.actions.loadMore()
    await flush()
    wire.reply({ items: [{ ...STUDENT, fullName: "Restarted" }], nextCursor: null })
    value.controller.actions.restart()
    expect(value.controller.getSnapshot()).toEqual({
      status: "loading-initial",
      rows: [],
      hasMore: false,
    })
    await flush()
    old.resolve(jsonResponse(PAGE))
    await flush()
    expect(value.controller.getSnapshot().rows.map((row) => row.fullName)).toEqual(["Restarted"])
    expect(requestedCursor(2)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(wire.fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
  })

  it("cancelling incremental work preserves the accepted cursor and quietly permits a later explicit load", async () => {
    const value = await ready("accepted")
    const old = controlledPromise<Response>()
    wire.enqueue(old.promise)
    value.controller.actions.loadMore()
    await flush()
    value.controller.actions.cancel()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(value.controller.getSnapshot().rows).toHaveLength(1)
    wire.reply({ items: [], nextCursor: null })
    value.controller.actions.loadMore()
    await flush()
    old.resolve(jsonResponse(PAGE))
    await flush()
    expect(value.controller.getSnapshot().rows).toHaveLength(1)
    expect(requestedCursor(1)).toBe("accepted")
    expect(requestedCursor(2)).toBe("accepted")
    expect(wire.fetch).toHaveBeenCalledTimes(3)
  })
})

describe("listing controller publication boundary", () => {
  it("a forged ticket settles initial loading with no data or automatic retry", async () => {
    const forged = { kind: "page", toJSON: () => "[GuardedStudentsPage]" } as GuardedStudentsPage
    const list = vi.fn(async () => forged)
    const value = harness({ list })
    await value.signIn()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    await flush()
    expect(list).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("discards a real ticket made unusable in the post-adapter async gap without refreshing again", async () => {
    const value = await authenticated()
    const delivered = controlledPromise<void>()
    // Preserve the actual adapter; only hold its already-completed ticket at the consumer boundary.
    value.list.mockImplementation(async (options) => {
      const result = await createAdapterCall(value, options)
      await delivered.promise
      return result
    })
    wire.reply()
    value.activate()
    await flush()
    value.advance(840_000, false)
    delivered.resolve()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("rechecks epoch/operation after publication validation synchronously retires the runtime", async () => {
    const value = await authenticated()
    value.readPage.mockImplementation((ticket) => {
      value.h.runtime.actions.logout()
      return readStudentsPageForPublication(ticket)
    })
    wire.reply()
    value.activate()
    await flush()
    expect(value.readPage).toHaveBeenCalledTimes(1)
    expect(value.controller.getSnapshot()).toEqual({
      status: "unauthenticated",
      rows: [],
      hasMore: false,
    })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("commits atomically in the publication callback stack, before another microtask can retire it", async () => {
    const value = await authenticated()
    const trace: string[] = []
    value.readPage.mockImplementation((ticket) => {
      const page = readStudentsPageForPublication(ticket)
      trace.push("validate")
      void Promise.resolve().then(() => {
        trace.push("later")
        expect(value.controller.getSnapshot().status).toBe("ready")
        value.h.runtime.actions.logout()
      })
      return page
    })
    value.controller.subscribe(() => {
      if (value.controller.getSnapshot().status === "ready") trace.push("commit")
    })
    wire.reply()
    value.activate()
    await flush()
    expect(trace).toEqual(["validate", "commit", "later"])
    expect(value.controller.getSnapshot().rows).toEqual([])
  })
})

describe("listing controller lifecycle and real-runtime races", () => {
  async function atStage(stage: "acquisition" | "initial" | "refresh" | "replay" | "incremental") {
    const value =
      stage === "incremental"
        ? await ready()
        : await authenticated(stage === "acquisition" ? 60 : 900)
    const late = controlledPromise<Response>()
    if (stage === "initial" || stage === "incremental") wire.enqueue(late.promise)
    if (stage === "refresh" || stage === "replay") wire.reply({}, 401)
    if (stage === "replay") wire.enqueue(late.promise)
    if (stage === "incremental") value.controller.actions.loadMore()
    else value.activate()
    await flush()
    if (stage === "replay") {
      value.renew()
      await flush()
    }
    return { ...value, late }
  }

  it.each(["acquisition", "initial", "refresh", "replay", "incremental"] as const)(
    "logout during %s synchronously clears data and rejects late completion",
    async (stage) => {
      const value = await atStage(stage)
      value.h.runtime.actions.logout()
      expect(value.controller.getSnapshot()).toEqual({
        status: "unauthenticated",
        rows: [],
        hasMore: false,
      })
      value.late.resolve(jsonResponse(PAGE))
      if (stage === "acquisition" || stage === "refresh")
        value.attempt.renewals[0].resolve({ kind: "authenticated", session: value.h.session() })
      await flush()
      expect(value.controller.getSnapshot().rows).toEqual([])
      expect(value.list).toHaveBeenCalledTimes(stage === "incremental" ? 2 : 1)
      expect(wire.fetch).toHaveBeenCalledTimes(
        stage === "acquisition" ? 0 : stage === "replay" || stage === "incremental" ? 2 : 1,
      )
    },
  )

  it("clears rows/cursor/errors before abort callbacks or reentrant observers run", async () => {
    const value = await ready("private-cursor")
    const late = controlledPromise<Response>()
    const seen = vi.fn()
    value.list.mockImplementationOnce((options) => {
      options?.signal?.addEventListener("abort", () => {
        expect(value.controller.getSnapshot()).toEqual({
          status: "unauthenticated",
          rows: [],
          hasMore: false,
        })
        value.controller.actions.loadMore()
        seen()
      })
      return createAdapterCall(value, options)
    })
    wire.enqueue(late.promise)
    value.controller.actions.loadMore()
    await flush()
    value.h.runtime.actions.logout()
    expect(seen).toHaveBeenCalledTimes(1)
    late.resolve(jsonResponse(PAGE))
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it.each(["forbidden", "failure", "page"] as const)(
    "a mocked old %s result cannot replace a new session's listing",
    async (kind) => {
      const value = await authenticated()
      const late = controlledPromise<AuthenticatedStudentsResult>()
      value.list.mockImplementationOnce(() => late.promise)
      value.activate()
      await flush()
      await value.signIn(900, true, "synthetic-new-generation")
      wire.reply({ items: [{ ...STUDENT, fullName: "New Session" }], nextCursor: null })
      value.controller.actions.loadInitial()
      await flush()
      const current = value.controller.getSnapshot()
      late.resolve(
        kind === "failure"
          ? { kind: "failure", error: { kind: "http", status: 500 } }
          : kind === "forbidden"
            ? { kind: "forbidden" }
            : ({ kind: "page", toJSON: () => "[GuardedStudentsPage]" } as GuardedStudentsPage),
      )
      await flush()
      expect(value.controller.getSnapshot()).toBe(current)
      expect(current.rows[0].fullName).toBe("New Session")
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(value.list).toHaveBeenCalledTimes(2)
    },
  )

  it("a late failed old operation cannot overwrite a restarted first-page result", async () => {
    const value = await authenticated()
    const late = controlledPromise<AuthenticatedStudentsResult>()
    value.list.mockImplementationOnce(() => late.promise)
    value.activate()
    await flush()
    wire.reply()
    value.controller.actions.restart()
    await flush()
    const current = value.controller.getSnapshot()
    late.resolve({ kind: "failure", error: { kind: "http", status: 503 } })
    await flush()
    expect(value.controller.getSnapshot()).toBe(current)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("old activation cleanup cannot retire a newer activation or its pending GET", async () => {
    const value = await authenticated()
    wire.reply()
    const oldOff = value.activate()
    await flush()
    oldOff()
    expect(value.controller.getSnapshot().status).toBe("idle")
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    value.activate()
    await flush()
    oldOff()
    expect(value.controller.getSnapshot().status).toBe("loading-initial")
    late.resolve(jsonResponse(PAGE))
    await flush()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("unmount cleanup removes subscriptions and data but neither destroys nor logs out auth", async () => {
    const value = await authenticated()
    const destroy = vi.spyOn(value.h.runtime, "destroy")
    const invalidations = new Set<() => void>()
    const states = new Set<() => void>()
    const originalInvalidation = value.h.runtime.subscribeInvalidation
    const originalState = value.h.runtime.subscribe
    vi.spyOn(value.h.runtime, "subscribeInvalidation").mockImplementation((listener) => {
      invalidations.add(listener)
      const off = originalInvalidation(listener)
      return () => {
        invalidations.delete(listener)
        off()
      }
    })
    vi.spyOn(value.h.runtime, "subscribe").mockImplementation((listener) => {
      states.add(listener)
      const off = originalState(listener)
      return () => {
        states.delete(listener)
        off()
      }
    })
    wire.reply()
    const off = value.activate()
    await flush()
    expect(invalidations.size).toBe(1)
    expect(states.size).toBe(1)
    off()
    expect(value.controller.getSnapshot()).toBe(value.controller.getServerSnapshot())
    expect(invalidations.size).toBe(0)
    expect(states.size).toBe(0)
    expect(destroy).not.toHaveBeenCalled()
    expect(value.attempt.dispose).not.toHaveBeenCalled()
    expect(value.h.runtime.getSnapshot().status).toBe("authenticated")
    expect(vi.getTimerCount()).toBe(0)
    wire.reply({ items: [], nextCursor: null })
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("empty")
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("unmount during shared renewal does not cancel another valid consumer", async () => {
    const value = await authenticated(60)
    const off = value.activate()
    await flush()
    const other = createAdapterCall(value)
    off()
    expect(value.controller.getSnapshot().status).toBe("idle")
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(value.attempt.dispose).not.toHaveBeenCalled()
    wire.reply()
    value.renew()
    expect((await other).kind).toBe("page")
    await flush()
    expect(value.controller.getSnapshot().rows).toEqual([])
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("simulated document retirement synchronously clears accepted pages", async () => {
    const value = await ready()
    window.dispatchEvent(new Event("pagehide"))
    expect(value.controller.getSnapshot()).toEqual({
      status: "unauthenticated",
      rows: [],
      hasMore: false,
    })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a throwing observer does not block cleanup or another listener", async () => {
    const value = await ready()
    value.controller.subscribe(() => {
      throw new Error("Synthetic observer failure")
    })
    const observer = vi.fn()
    value.controller.subscribe(observer)
    value.h.runtime.actions.logout()
    expect(observer).toHaveBeenCalledTimes(1)
    expect(value.controller.getSnapshot().rows).toEqual([])
  })
})

describe("listing controller authentication and explicit recovery", () => {
  it("current forbidden clears accepted data/cursor without refreshing", async () => {
    const value = await ready()
    wire.reply({}, 403)
    value.controller.actions.loadMore()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "forbidden",
      rows: [],
      hasMore: false,
    })
    for (const action of Object.values(value.controller.actions)) action()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(value.attempt.refresh).not.toHaveBeenCalled()
  })

  it("local access expiry clears data without runtime generation retirement", async () => {
    const value = await ready()
    value.advance(900_000)
    expect(value.controller.getSnapshot()).toEqual({
      status: "auth-recovery-required",
      rows: [],
      hasMore: false,
    })
    expect(value.attempt.dispose).not.toHaveBeenCalled()
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    value.controller.actions.loadMore()
    value.controller.actions.loadInitial()
    value.controller.actions.restart()
    await flush()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("hides retained rows while refreshing and permits the existing 401 replay to append safely", async () => {
    const value = await ready("retained-cursor")
    const firstRow = value.controller.getSnapshot().rows[0]
    wire.reply({}, 401)
    value.controller.actions.loadMore()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "refreshing",
      rows: [],
      hasMore: false,
    })
    value.controller.actions.loadMore()
    value.controller.actions.retryRenewal()
    value.controller.actions.restart()
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    wire.reply({ items: [STUDENT], nextCursor: null })
    value.renew()
    await flush()
    expect(value.controller.getSnapshot().rows).toHaveLength(2)
    expect(value.controller.getSnapshot().rows[0]).toBe(firstRow)
    expect(requestedCursor(1)).toBe("retained-cursor")
    expect(requestedCursor(2)).toBe("retained-cursor")
    expect(wire.fetch).toHaveBeenCalledTimes(3)
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("recoverable renewal failure clears data and stops automatic listing work", async () => {
    const value = await ready()
    wire.reply({}, 401)
    value.controller.actions.loadMore()
    await flush()
    value.attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "auth-recovery-required",
      rows: [],
      hasMore: false,
    })
    value.controller.actions.loadInitial()
    value.controller.actions.loadMore()
    value.controller.actions.retry()
    value.controller.actions.restart()
    await flush()
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("explicit renewal is duplicate-safe and success restarts from page one, not a cleared cursor", async () => {
    const value = await ready("discard-this-cursor")
    value.advance(900_000)
    value.controller.actions.retryRenewal()
    value.controller.actions.retryRenewal()
    expect(value.controller.getSnapshot()).toEqual({
      status: "recovering",
      rows: [],
      hasMore: false,
    })
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    wire.reply({ items: [STUDENT], nextCursor: null })
    value.renew()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(value.controller.getSnapshot().rows).toHaveLength(1)
    expect(requestedCursor(1)).toBeNull()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it.each(["transient", "terminal"] as const)(
    "failed explicit renewal (%s) never forms a GET/refresh loop",
    async (kind) => {
      const value = await ready()
      value.advance(900_000)
      value.controller.actions.retryRenewal()
      value.attempt.renewals[0].resolve(
        kind === "transient"
          ? authFailure("refresh-unavailable", "retry-refresh")
          : authFailure("refresh-rejected"),
      )
      await flush()
      expect(value.controller.getSnapshot()).toEqual({
        status: kind === "transient" ? "auth-recovery-required" : "auth-required",
        rows: [],
        hasMore: false,
      })
      value.controller.actions.loadInitial()
      value.controller.actions.retry()
      await flush()
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
      expect(value.attempt.dispose).toHaveBeenCalledTimes(kind === "terminal" ? 1 : 0)
    },
  )

  it.each(["logout", "replacement", "cancel"] as const)(
    "%s during explicit recovery prevents its old completion from starting a GET",
    async (event) => {
      const value = await ready()
      value.advance(900_000)
      value.controller.actions.retryRenewal()
      if (event === "logout") value.h.runtime.actions.logout()
      else if (event === "replacement")
        await value.signIn(900, true, "synthetic-new-generation", 0, true)
      else value.controller.actions.cancel()
      value.attempt.renewals[0].resolve({ kind: "authenticated", session: value.h.session() })
      await flush()
      expect(value.controller.getSnapshot().rows).toEqual([])
      expect(wire.fetch).toHaveBeenCalledTimes(1)
      expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    },
  )

  it("terminal second-401 expiry clears pages and requires sign-in, never another refresh", async () => {
    const value = await ready()
    wire.reply({}, 401)
    value.controller.actions.loadMore()
    await flush()
    wire.reply({}, 401)
    value.renew()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "auth-required",
      rows: [],
      hasMore: false,
    })
    value.controller.actions.retryRenewal()
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(3)
  })
})

describe("listing controller safe failures and discard outcomes", () => {
  it.each([400, 404, 429, 500, 503])(
    "HTTP %s permits only its documented explicit recovery",
    async (status) => {
      const value = await authenticated()
      wire.reply({}, status)
      value.activate()
      await flush()
      const snapshot = value.controller.getSnapshot()
      expect(snapshot).toEqual({
        status: "error",
        rows: [],
        hasMore: false,
        error: { kind: "http", status },
        retryable: false,
        ...(status === 429 || status >= 500 ? { retryPhase: "waiting" } : {}),
      })
      if (status === 400 || status === 404) {
        value.controller.actions.retry()
        await flush()
        expect(wire.fetch).toHaveBeenCalledTimes(1)
      } else {
        wire.reply({ items: [], nextCursor: null })
        vi.advanceTimersByTime(1000)
        value.controller.actions.retry()
        value.controller.actions.retry()
        await flush()
        expect(value.controller.getSnapshot().status).toBe("empty")
        expect(wire.fetch).toHaveBeenCalledTimes(2)
        expect(requestedCursor(1)).toBeNull()
      }
      expect(value.attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it.each(["network", "timeout", "configuration", "validation", "invalid-response"] as const)(
    "sanitized %s failure is safe and never automatically retried",
    async (kind) => {
      const list = vi.fn(async (): Promise<AuthenticatedStudentsResult> => ({
        kind: "failure",
        error: { kind, status: null },
      }))
      const value = harness({ list })
      await value.signIn()
      value.activate()
      await flush()
      expect(value.controller.getSnapshot()).toEqual({
        status: "error",
        rows: [],
        hasMore: false,
        error: { kind, status: null },
        retryable: false,
        ...(kind === "network" || kind === "timeout" ? { retryPhase: "waiting" } : {}),
      })
      await flush()
      expect(list).toHaveBeenCalledTimes(1)
      expect(wire.fetch).not.toHaveBeenCalled()
    },
  )

  it.each(["cancelled", "obsolete", "aborted"] as const)(
    "%s settles loading quietly without a visible transport error",
    async (kind) => {
      const list = vi.fn(async (): Promise<AuthenticatedStudentsResult> =>
        kind === "aborted"
          ? { kind: "failure", error: { kind: "aborted", status: null } }
          : { kind },
      )
      const value = harness({ list })
      await value.signIn()
      value.activate()
      await flush()
      expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
      expect(list).toHaveBeenCalledTimes(1)
    },
  )

  it("keeps untrusted student strings as plain projected data", async () => {
    const value = await authenticated()
    const name = '<script>synthetic</script><img src="x" onerror="synthetic">'
    wire.reply({
      items: [{ ...STUDENT, fullName: name, group: "<b>untrusted</b>", extra: "discard" }],
      nextCursor: null,
    })
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().rows[0]).toEqual({
      rowKey: "row-1",
      ...STUDENT,
      fullName: name,
      group: "<b>untrusted</b>",
    })
  })
})

describe("listing controller additional real publication and concurrency races", () => {
  it("reentrant replacement-document activation cannot be stolen by obsolete setup/cleanup", () => {
    const firstDocument = document.implementation.createHTMLDocument("Synthetic A")
    const secondDocument = document.implementation.createHTMLDocument("Synthetic B")
    const getRuntime = vi.fn(() => null)
    const controller = createStudentListingController({ getRuntime })
    vi.stubGlobal("window", { document: firstDocument })
    const firstOff = controller.activate()
    let once = false
    let replacementOff = () => {}
    const unsubscribe = controller.subscribe(() => {
      if (!once && controller.getSnapshot().status === "idle") {
        once = true
        replacementOff = controller.activate()
      }
    })
    vi.stubGlobal("window", { document: secondDocument })
    const obsoleteOff = controller.activate()
    expect(getRuntime).toHaveBeenCalledTimes(2)
    firstOff()
    obsoleteOff()
    expect(controller.getSnapshot().status).toBe("unauthenticated")
    unsubscribe()
    replacementOff()
    expect(controller.getSnapshot().status).toBe("idle")
  })

  it("logout after actual adapter completion but before controller delivery prevents publication", async () => {
    const value = await authenticated()
    const delivered = controlledPromise<void>()
    value.list.mockImplementation(async (options) => {
      const result = await value.adapterList(options)
      await delivered.promise
      return result
    })
    wire.reply()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("loading-initial")
    value.h.runtime.actions.logout()
    expect(value.controller.getSnapshot().rows).toEqual([])
    delivered.resolve()
    await flush()
    expect(value.readPage).not.toHaveBeenCalled()
    expect(value.controller.getSnapshot().status).toBe("unauthenticated")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("the real ticket's usability check can synchronously publish local expiry and retire the operation", async () => {
    const value = await authenticated()
    const delivered = controlledPromise<void>()
    value.list.mockImplementation(async (options) => {
      const result = await value.adapterList(options)
      await delivered.promise
      return result
    })
    wire.reply()
    value.activate()
    await flush()
    value.advance(900_000, false)
    expect(value.h.runtime.getSnapshot().status).toBe("authenticated")
    delivered.resolve()
    await flush()
    expect(value.readPage).toHaveBeenCalledTimes(1)
    expect(value.controller.getSnapshot()).toEqual({
      status: "auth-recovery-required",
      rows: [],
      hasMore: false,
    })
    expect(value.h.runtime.getSnapshot().status).toBe("expired")
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("an unusable incremental ticket clears retained rows and pagination without retrying", async () => {
    const value = await ready("discarded-on-invalid-publication")
    const delivered = controlledPromise<void>()
    value.list.mockImplementationOnce(async (options) => {
      const result = await value.adapterList(options)
      await delivered.promise
      return result
    })
    wire.reply()
    value.controller.actions.loadMore()
    await flush()
    value.advance(840_000, false)
    delivered.resolve()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("an unexpected publication validator exception fails closed instead of leaving loading pending", async () => {
    const value = await authenticated()
    value.readPage.mockImplementation(() => {
      throw new Error("Synthetic private validator fault")
    })
    wire.reply()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a late concurrent first 401 after transient failure cannot automatically restart renewal", async () => {
    const value = await ready("discarded")
    const late = controlledPromise<Response>()
    wire.reply({}, 401)
    wire.enqueue(late.promise)
    value.controller.actions.loadMore()
    const other = value.adapterList()
    await flush()
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    value.attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    await flush()
    expect((await other).kind).toBe("auth-recovery-required")
    expect(value.controller.getSnapshot().status).toBe("auth-recovery-required")
    late.resolve(jsonResponse({}, 401))
    await flush()
    value.controller.actions.loadMore()
    value.controller.actions.retry()
    value.controller.actions.loadInitial()
    await flush()
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(3)
  })

  it.each(["acquisition", "initial", "refresh", "replay"] as const)(
    "explicit cancellation during %s cannot publish or automatically replay",
    async (stage) => {
      const value = await authenticated(stage === "acquisition" ? 60 : 900)
      const late = controlledPromise<Response>()
      if (stage === "initial") wire.enqueue(late.promise)
      if (stage === "refresh" || stage === "replay") wire.reply({}, 401)
      if (stage === "replay") wire.enqueue(late.promise)
      value.activate()
      await flush()
      if (stage === "replay") {
        value.renew()
        await flush()
      }
      value.controller.actions.cancel()
      expect(["idle", "refreshing"]).toContain(value.controller.getSnapshot().status)
      if (stage === "acquisition" || stage === "refresh") value.renew()
      late.resolve(jsonResponse(PAGE))
      await flush()
      expect(value.controller.getSnapshot()).toEqual({ status: "idle", rows: [], hasMore: false })
      expect(value.attempt.dispose).not.toHaveBeenCalled()
      expect(value.attempt.refresh).toHaveBeenCalledTimes(stage === "initial" ? 0 : 1)
      expect(wire.fetch).toHaveBeenCalledTimes(
        stage === "acquisition" ? 0 : stage === "replay" ? 2 : 1,
      )
    },
  )

  it("a reentrant restart while notifying initial loading cannot dispatch the obsolete operation", async () => {
    const value = await authenticated()
    let once = false
    value.controller.subscribe(() => {
      if (!once && value.controller.getSnapshot().status === "loading-initial") {
        once = true
        value.controller.actions.restart()
      }
    })
    wire.reply()
    value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("ready")
    expect(value.list).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a reentrant unmount before dispatch prevents any adapter call", async () => {
    const value = await authenticated()
    let off = () => {}
    value.controller.subscribe(() => {
      if (value.controller.getSnapshot().status === "loading-initial") off()
    })
    off = value.activate()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("idle")
    expect(value.list).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("an external successful refresh hides then restores accepted pages without an automatic GET", async () => {
    const value = await ready("same-cursor")
    const rows = value.controller.getSnapshot().rows
    const refresh = value.h.runtime.actions.retryRefresh()
    expect(value.controller.getSnapshot()).toEqual({
      status: "refreshing",
      rows: [],
      hasMore: false,
    })
    value.renew()
    await refresh
    await flush()
    expect(value.controller.getSnapshot()).toEqual({ status: "ready", rows, hasMore: true })
    expect(value.controller.getSnapshot().rows).toBe(rows)
    expect(value.attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a real network failure permits one explicit retry without auth renewal", async () => {
    const value = await authenticated()
    wire.enqueue(() => Promise.reject(new TypeError("Synthetic hidden CORS detail")))
    value.activate()
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "error",
      rows: [],
      hasMore: false,
      error: { kind: "network", status: null },
      retryable: false,
      retryPhase: "waiting",
    })
    vi.advanceTimersByTime(1000)
    wire.reply({ items: [], nextCursor: null })
    value.controller.actions.retry()
    await flush()
    expect(value.controller.getSnapshot().status).toBe("empty")
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
  })

  it("a real request deadline settles safely and a late 401 cannot affect its explicitly retried page", async () => {
    const value = await authenticated()
    const late = controlledPromise<Response>()
    wire.enqueue(late.promise)
    value.activate()
    await flush()
    value.advance(10_000)
    await flush()
    expect(value.controller.getSnapshot()).toEqual({
      status: "error",
      rows: [],
      hasMore: false,
      error: { kind: "timeout", status: null },
      retryable: false,
      retryPhase: "waiting",
    })
    vi.advanceTimersByTime(1000)
    wire.reply()
    value.controller.actions.retry()
    await flush()
    const current = value.controller.getSnapshot()
    late.resolve(jsonResponse({}, 401))
    await flush()
    expect(value.controller.getSnapshot()).toBe(current)
    expect(value.attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
