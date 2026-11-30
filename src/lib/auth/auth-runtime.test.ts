import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AUTH_TIMING, createAuthRuntime } from "@/lib/auth/auth-runtime"
import { authFailure } from "@/lib/auth/errors"
import { UNAUTHENTICATED_SNAPSHOT } from "@/lib/auth/runtime-types"
import type { AccessCredential, AuthRuntime } from "@/lib/auth/runtime-types"
import {
  configureTestCognito,
  installAuthGuards,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
} from "@/test/auth-test-support"
import { ControlledSession, runtimeHarness } from "@/test/auth-runtime-support"

let guards: ReturnType<typeof installAuthGuards>
let harnesses: ReturnType<typeof runtimeHarness>[]

beforeEach(() => {
  guards = installAuthGuards()
  harnesses = []
})

afterEach(() => {
  for (const harness of harnesses) harness.runtime.destroy()
  guards.finish()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function harness() {
  const value = runtimeHarness()
  harnesses.push(value)
  return value
}

async function authenticated(h = harness(), remaining = 900, drift = 0, teacherHint = true) {
  const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
  const attempt = h.attempts.at(-1)!
  const session = attempt.own(h.session(remaining, drift, teacherHint))
  attempt.signInResult.resolve({ kind: "authenticated", session })
  expect(await pending).toEqual({ kind: "completed" })
  return { h, attempt, session }
}

async function credential(runtime: AuthRuntime): Promise<AccessCredential> {
  const result = await runtime.credentials.acquire()
  if (result.kind !== "credential") throw new Error("Expected synthetic credential capability")
  return result.credential
}

async function challenged(h = harness()) {
  const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
  const attempt = h.attempts[0]
  attempt.signInResult.resolve({
    kind: "new-password-required",
    requiredAttributes: [{ name: "name", label: "Full name", inputType: "text" }],
  })
  await pending
  return { h, attempt }
}

describe("private authentication runtime", () => {
  it("creates no server runtime or adapter", async () => {
    vi.stubGlobal("window", undefined)
    const createAttempt = vi.fn()
    const imported = await import("./auth-runtime")
    expect(() => imported.createAuthRuntime({ createAttempt })).toThrow("browser-only")
    expect(createAttempt).not.toHaveBeenCalled()
  })

  it("starts anonymous, reads stable snapshots, and never restores or creates an attempt on read", () => {
    const h = harness()
    expect(h.runtime.getSnapshot()).toBe(UNAUTHENTICATED_SNAPSHOT)
    expect(h.runtime.getSnapshot()).toBe(h.runtime.getSnapshot())
    expect(h.createAttempt).not.toHaveBeenCalled()
    expect(h.timers.length).toBe(0)
  })

  it("subscribes and unsubscribes without duplicate notifications or logout", async () => {
    const h = harness()
    const listener = vi.fn()
    const first = h.runtime.subscribe(listener)
    const second = h.runtime.subscribe(listener)
    const result = authenticated(h)
    expect(listener).toHaveBeenCalledTimes(1)
    await result
    expect(listener).toHaveBeenCalledTimes(2)
    first()
    second()
    h.runtime.actions.logout()
    expect(listener).toHaveBeenCalledTimes(2)
    const snapshot = h.runtime.getSnapshot()
    h.runtime.actions.logout()
    expect(h.runtime.getSnapshot()).toBe(snapshot)
  })

  it("passes passwords unchanged and publishes only sanitized state/results", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(h.runtime.getSnapshot()).toEqual({ status: "signing-in" })
    const attempt = h.attempts[0]
    expect(attempt.signIn.mock.calls[0][1] === SYNTHETIC_PASSWORD).toBe(true)
    attempt.signInResult.resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect(await pending).toEqual({ kind: "completed" })
    expect(h.runtime.getSnapshot()).toEqual({ status: "authenticated", teacherHint: true })
    const text = JSON.stringify(h.runtime.getSnapshot())
    for (const secret of [
      SYNTHETIC_EMAIL,
      SYNTHETIC_PASSWORD,
      "synthetic-runtime-access",
      "revision",
      "generation",
      "session",
      "identity",
    ])
      expect(text.includes(secret)).toBe(false)
  })

  it("sanitizes failures rather than copying adapter error messages", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    h.attempts[0].signInResult.resolve({
      kind: "failure",
      error: {
        code: "authentication-failed",
        message: "synthetic-private-response",
        recovery: "fresh-sign-in",
      },
    })
    expect(await pending).toMatchObject({ error: { code: "authentication-failed" } })
    expect(h.runtime.getSnapshot().status).toBe("recoverable-failure")
    expect(JSON.stringify(h.runtime.getSnapshot()).includes("synthetic-private-response")).toBe(
      false,
    )
    expect(h.attempts[0].dispose).toHaveBeenCalledTimes(1)
  })

  it("handles missing configuration through the real adapter without loading/authenticating", async () => {
    configureTestCognito()
    vi.stubEnv("NEXT_PUBLIC_COGNITO_CLIENT_ID", "")
    const runtime = createAuthRuntime()
    try {
      expect(await runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
        error: { code: "configuration-unavailable" },
      })
    } finally {
      runtime.destroy()
    }
  })

  it("rejects a duplicate synchronously before allocating a second attempt", async () => {
    const h = harness()
    const first = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    const second = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(h.createAttempt).toHaveBeenCalledTimes(1)
    expect(await second).toMatchObject({ error: { code: "operation-in-progress" } })
    h.runtime.actions.logout()
    expect(await first).toEqual({ kind: "obsolete" })
  })

  it("explicitly replaces A with B and ignores late A success/failure", async () => {
    const h = harness()
    const a = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    const b = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD, { replace: true })
    expect(await a).toEqual({ kind: "obsolete" })
    const second = h.attempts[1]
    second.signInResult.resolve({ kind: "authenticated", session: second.own(h.session()) })
    await b
    const snapshot = h.runtime.getSnapshot()
    h.attempts[0].signInResult.resolve({
      kind: "authenticated",
      session: h.session(1000, 0, false),
    })
    await Promise.resolve()
    expect(h.runtime.getSnapshot()).toBe(snapshot)
    expect(h.attempts[0].dispose).toHaveBeenCalledTimes(1)
    expect(h.attempts[1].dispose).not.toHaveBeenCalled()
  })

  it("does not adopt a result delivered by the adapter before logout but consumed afterward", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    h.attempts[0].signInResult.resolve({
      kind: "authenticated",
      session: h.attempts[0].own(h.session()),
    })
    h.runtime.actions.logout()
    expect(await pending).toEqual({ kind: "obsolete" })
    await Promise.resolve()
    expect(h.runtime.getSnapshot()).toBe(UNAUTHENTICATED_SNAPSHOT)
  })

  it("times out A, permits fresh B, and ignores A's late completion and old timer", async () => {
    const h = harness()
    const a = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    const oldTimer = h.timers[0]
    h.advance(AUTH_TIMING.signInMs)
    expect(await a).toMatchObject({ error: { code: "operation-timeout" } })
    const b = await authenticated(h)
    oldTimer.callback()
    h.attempts[0].signInResult.resolve(authFailure("authentication-failed"))
    await Promise.resolve()
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
    expect(b.attempt.dispose).not.toHaveBeenCalled()
  })

  it("uses elapsed time to bound waiting even if the wall clock moves backward", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    h.moveWall(-3_600_000)
    h.advance(AUTH_TIMING.signInMs)
    expect(await pending).toMatchObject({ error: { code: "operation-timeout" } })
  })

  it("checks an expired operation deadline when committing even if timers have not fired", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    h.advance(AUTH_TIMING.signInMs, false)
    h.attempts[0].signInResult.resolve({
      kind: "authenticated",
      session: h.attempts[0].own(h.session()),
    })
    expect(await pending).toMatchObject({ error: { code: "operation-timeout" } })
  })

  it("retains the original challenge and deadline after correctable local failures", async () => {
    const { h, attempt } = await challenged()
    h.advance(60_000)
    const completion = h.runtime.actions.completeNewPassword(" Synthetic-New1! ", [])
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "new-password-required",
      pending: true,
    })
    expect(attempt.completeNewPassword.mock.calls[0][0] === " Synthetic-New1! ").toBe(true)
    attempt.completions[0].resolve(authFailure("invalid-challenge", "retry-challenge"))
    expect(await completion).toMatchObject({ error: { recovery: "retry-challenge" } })
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "new-password-required",
      pending: false,
    })
    expect(attempt.dispose).not.toHaveBeenCalled()
    h.advance(120_000)
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "expired",
      reason: "challenge-expired",
    })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it("anchors challenge lifetime conservatively to sign-in start, not callback arrival", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    h.advance(20_000)
    h.attempts[0].signInResult.resolve({ kind: "new-password-required", requiredAttributes: [] })
    await pending
    h.advance(160_000)
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "expired",
      reason: "challenge-expired",
    })
  })

  it("supports successful challenge completion without exposing submitted values", async () => {
    const { h, attempt } = await challenged()
    const pending = h.runtime.actions.completeNewPassword("Synthetic-New1!", [
      { name: "name", value: "Synthetic Name" },
    ])
    attempt.completions[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect(await pending).toEqual({ kind: "completed" })
    expect(h.runtime.getSnapshot()).toEqual({ status: "authenticated", teacherHint: true })
    expect(h.timers.filter((timer) => timer.active).length).toBe(1)
  })

  it("retires terminal challenge failures and cancellation", async () => {
    const { h, attempt } = await challenged()
    const pending = h.runtime.actions.completeNewPassword("Synthetic-New1!", [])
    attempt.completions[0].resolve(authFailure("invalid-challenge", "fresh-sign-in"))
    await pending
    expect(h.runtime.getSnapshot()).toMatchObject({ status: "expired", recovery: "fresh-sign-in" })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    const other = await challenged()
    other.h.runtime.actions.cancelChallenge()
    expect(other.h.runtime.getSnapshot()).toBe(UNAUTHENTICATED_SNAPSHOT)
    expect(other.attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it.each(["logout", "cancelChallenge"] as const)(
    "settles pending challenge completion on %s",
    async (action) => {
      const { h, attempt } = await challenged()
      const pending = h.runtime.actions.completeNewPassword("Synthetic-New1!", [])
      h.runtime.actions[action]()
      expect(await pending).toEqual({ kind: "obsolete" })
      attempt.completions[0].resolve({ kind: "authenticated", session: h.session() })
      await Promise.resolve()
      expect(h.runtime.getSnapshot()).toBe(UNAUTHENTICATED_SNAPSHOT)
    },
  )

  it("bounds challenge completion and checks lifetime before accepting late input", async () => {
    const { h } = await challenged()
    const pending = h.runtime.actions.completeNewPassword("Synthetic-New1!", [])
    h.advance(AUTH_TIMING.completePasswordMs)
    expect(await pending).toMatchObject({ error: { code: "operation-timeout" } })
    const other = await challenged()
    other.h.advance(AUTH_TIMING.challengeMs, false)
    expect(await other.h.runtime.actions.completeNewPassword("Synthetic-New1!", [])).toMatchObject({
      error: { code: "invalid-challenge" },
    })
    expect(other.attempt.completeNewPassword).not.toHaveBeenCalled()
    expect(other.attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it("returns an opaque current credential above the safety window without refresh", async () => {
    const { h, attempt } = await authenticated()
    const access = await credential(h.runtime)
    expect(access.isCurrent()).toBe(true)
    expect(access.readAccessToken() === "synthetic-runtime-access").toBe(true)
    expect(Object.keys(access)).toEqual([])
    expect(Object.keys(access.identity)).toEqual([])
    expect(JSON.stringify(access).includes("synthetic-runtime-access")).toBe(false)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  describe("CR-1 observed expiry across wall-clock rollback", () => {
    it("keeps an existing lease unusable without invalidating its identity twice", async () => {
      const { h, attempt } = await authenticated()
      const old = await credential(h.runtime)
      expect(old.isCurrent()).toBe(true)
      const initial = h.runtime.getProtectedDataInvalidationEpoch()
      const observer = vi.fn()
      h.runtime.subscribe(observer)

      h.advance(900_000, false) // Point-of-use expiry before timer delivery.
      expect(old.readAccessToken()).toBeNull()
      const expired = h.runtime.getProtectedDataInvalidationEpoch()
      expect(expired).not.toBe(initial)
      expect(h.runtime.getSnapshot()).toMatchObject({
        status: "expired",
        reason: "access-expired",
        recovery: "retry-refresh",
      })
      h.moveWall(-120_000)
      expect(h.runtime.credentials.isCurrent(old.identity)).toBe(true)
      expect.soft(old.isCurrent()).toBe(false)
      expect.soft(old.readAccessToken() === null).toBe(true)
      h.moveWall(120_000)
      expect(old.isCurrent()).toBe(false)
      expect(h.runtime.getProtectedDataInvalidationEpoch()).toBe(expired)
      expect(observer).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    })

    it("renews the latched revision once and permits a distinct expiry of its replacement", async () => {
      const { h, attempt } = await authenticated()
      const old = await credential(h.runtime)
      h.advance(900_000) // Timer-observed expiry.
      const expired = h.runtime.getProtectedDataInvalidationEpoch()
      h.moveWall(-120_000)
      const acquired = credential(h.runtime)
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      const joined = h.runtime.actions.retryRefresh()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })

      const replacement = await acquired
      expect(await joined).toEqual({ kind: "completed" })
      expect(replacement.identity).not.toBe(old.identity)
      expect(replacement.isCurrent()).toBe(true)
      expect(replacement.readAccessToken() !== null).toBe(true)
      expect(old.isCurrent()).toBe(false)
      expect(old.readAccessToken()).toBeNull()
      expect(h.runtime.getProtectedDataInvalidationEpoch()).toBe(expired)
      h.advance(900_000)
      expect(replacement.isCurrent()).toBe(false)
      expect(h.runtime.getProtectedDataInvalidationEpoch()).not.toBe(expired)
    })

    it("discards a refresh result if its replacement expired before the waiter resumed", async () => {
      const { h, attempt } = await authenticated()
      const old = await credential(h.runtime)
      const pending = h.runtime.credentials.renewRejected(old.identity)
      // Publication is synchronous; the awaiter consumes the result after these clock changes.
      h.runtime.subscribe(() => {
        if (h.runtime.getSnapshot().status !== "authenticated") return
        h.advance(900_000)
        h.moveWall(-120_000)
      })
      attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
      expect((await pending).kind).toBe("obsolete")
      expect(h.runtime.getSnapshot()).toMatchObject({
        status: "expired",
        recovery: "retry-refresh",
      })
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(attempt.dispose).not.toHaveBeenCalled()
    })
  })

  it.each([60, 59, 0, -10])("renews on demand at %s seconds remaining", async (remaining) => {
    const { h, attempt } = await authenticated()
    h.advance((900 - remaining) * 1000)
    expect(attempt.refresh).not.toHaveBeenCalled()
    const pending = h.runtime.credentials.acquire()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect((await pending).kind).toBe("credential")
  })

  it.each([120, -120])(
    "uses SDK clock drift %s rather than an unadjusted expiry",
    async (drift) => {
      const { h, attempt } = await authenticated(harness(), 61, drift)
      const access = await credential(h.runtime)
      expect(access.isCurrent()).toBe(true)
      expect(attempt.refresh).not.toHaveBeenCalled()
      h.advance(1000)
      const pending = h.runtime.credentials.acquire()
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      attempt.renewals[0].resolve({
        kind: "authenticated",
        session: attempt.own(h.session(900, drift)),
      })
      expect((await pending).kind).toBe("credential")
    },
  )

  it("does not turn a false teacher hint into frontend authorization", async () => {
    const { h } = await authenticated(harness(), 900, 0, false)
    expect((await credential(h.runtime)).isCurrent()).toBe(true)
    expect(h.runtime.getSnapshot()).toEqual({ status: "authenticated", teacherHint: false })
  })

  it("joins concurrent renewal requests into one flight and accepts a new revision", async () => {
    const { h, attempt } = await authenticated()
    const original = await credential(h.runtime)
    h.advance(841_000)
    const pending = [
      h.runtime.credentials.acquire(),
      h.runtime.credentials.acquire(),
      h.runtime.credentials.renewRejected(original.identity),
    ]
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(original.readAccessToken()).toBeNull()
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    const results = await Promise.all(pending)
    expect(results.every((result) => result.kind === "credential")).toBe(true)
    const identities = results.map((result) =>
      result.kind === "credential" ? result.credential.identity : null,
    )
    expect(new Set(identities).size).toBe(1)
    expect(h.runtime.credentials.isCurrent(original.identity)).toBe(false)
  })

  it("joins during the adapter hand-off after the old session handle was already revoked", async () => {
    const { h, attempt, session } = await authenticated()
    const old = await credential(h.runtime)
    const first = h.runtime.credentials.renewRejected(old.identity)
    session.revoke()
    const second = h.runtime.credentials.acquire()
    expect(attempt.dispose).not.toHaveBeenCalled()
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect((await first).kind).toBe("credential")
    expect((await second).kind).toBe("credential")
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("cancels the old local expiry timer during refresh instead of inspecting a revoked handle", async () => {
    const { h, attempt, session } = await authenticated()
    const old = await credential(h.runtime)
    const expiry = h.timers.find((timer) => timer.active)!
    const pending = h.runtime.credentials.renewRejected(old.identity)
    expect(expiry.active).toBe(false)
    session.revoke()
    expiry.callback()
    h.advance(30_000)
    expect(attempt.dispose).not.toHaveBeenCalled()
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect((await pending).kind).toBe("credential")
  })

  it("makes a delayed credential consumer reacquire inside the safety window without synchronous networking", async () => {
    const { h, attempt } = await authenticated()
    const old = await credential(h.runtime)
    h.advance(840_000, false)
    expect(old.readAccessToken()).toBeNull()
    expect(old.isCurrent()).toBe(false)
    expect(h.runtime.credentials.isCurrent(old.identity)).toBe(true)
    expect(attempt.refresh).not.toHaveBeenCalled()
    const pending = h.runtime.credentials.acquire()
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect((await pending).kind).toBe("credential")
  })

  it("does not let an invalid retry-refresh action retire a sign-in or challenge", async () => {
    const h = harness()
    const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(await h.runtime.actions.retryRefresh()).toMatchObject({
      error: { code: "operation-in-progress" },
    })
    const attempt = h.attempts[0]
    attempt.signInResult.resolve({ kind: "new-password-required", requiredAttributes: [] })
    await pending
    expect(await h.runtime.actions.retryRefresh()).toMatchObject({
      error: { code: "credential-unavailable" },
    })
    expect(h.runtime.getSnapshot().status).toBe("new-password-required")
    expect(attempt.dispose).not.toHaveBeenCalled()
  })

  it("expires a pending challenge completion at the original challenge lifetime even before its operation timeout", async () => {
    const { h, attempt } = await challenged()
    h.advance(170_000)
    const pending = h.runtime.actions.completeNewPassword("Synthetic-New1!", [])
    h.advance(10_000)
    expect(await pending).toMatchObject({ error: { code: "challenge-expired" } })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    attempt.completions[0].resolve({ kind: "authenticated", session: h.session() })
    await Promise.resolve()
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "expired",
      reason: "challenge-expired",
    })
  })

  it("does not accept forged credential identities even when their JSON matches", async () => {
    const { h, attempt } = await authenticated()
    const original = await credential(h.runtime)
    const forged = { toJSON: () => original.identity.toJSON() }
    expect(h.runtime.credentials.isCurrent(forged)).toBe(false)
    expect(h.runtime.credentials.invalidateIfCurrent(forged)).toBe(false)
    expect(await h.runtime.credentials.renewRejected(forged)).toEqual({ kind: "obsolete" })
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(original.isCurrent()).toBe(true)
  })

  it("forces renewal while valid and reuses the newer revision for a delayed rejection", async () => {
    const { h, attempt } = await authenticated()
    const first = await credential(h.runtime)
    const pending = h.runtime.credentials.renewRejected(first.identity)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    const renewed = await pending
    const delayed = await h.runtime.credentials.renewRejected(first.identity)
    expect(renewed.kind).toBe("credential")
    expect(delayed.kind).toBe("credential")
    if (renewed.kind === "credential" && delayed.kind === "credential")
      expect(delayed.credential.identity).toBe(renewed.credential.identity)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("never renews or invalidates B because a request from A failed", async () => {
    const a = await authenticated()
    const old = await credential(a.h.runtime)
    const b = await authenticated(a.h)
    expect(await a.h.runtime.credentials.renewRejected(old.identity)).toEqual({ kind: "obsolete" })
    expect(a.h.runtime.credentials.invalidateIfCurrent(old.identity)).toBe(false)
    expect(b.attempt.refresh).not.toHaveBeenCalled()
    expect(old.isCurrent()).toBe(false)
    expect((await credential(a.h.runtime)).isCurrent()).toBe(true)
  })

  it("conditionally invalidates only the current revision, including an explicit forbidden outcome", async () => {
    const { h, attempt } = await authenticated()
    const first = await credential(h.runtime)
    const renewed = h.runtime.credentials.renewRejected(first.identity)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    const result = await renewed
    expect(h.runtime.credentials.invalidateIfCurrent(first.identity, "forbidden")).toBe(false)
    if (result.kind !== "credential") throw new Error("Expected renewed identity")
    expect(h.runtime.credentials.invalidateIfCurrent(result.credential.identity, "forbidden")).toBe(
      true,
    )
    expect(h.runtime.getSnapshot()).toEqual({ status: "forbidden" })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    expect(result.credential.isCurrent()).toBe(false)
  })

  it.each([
    authFailure("refresh-rejected"),
    authFailure("refresh-unavailable", "fresh-sign-in"),
    authFailure("disposed", "none"),
  ])("retires terminal refresh result %# according to code AND recovery", async (outcome) => {
    const { h, attempt } = await authenticated()
    const first = await credential(h.runtime)
    const pending = h.runtime.credentials.renewRejected(first.identity)
    attempt.renewals[0].resolve(outcome)
    expect(await pending).toMatchObject({ kind: "failure", error: { recovery: "fresh-sign-in" } })
    expect(h.runtime.getSnapshot()).toMatchObject({ status: "expired", recovery: "fresh-sign-in" })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    expect(first.readAccessToken()).toBeNull()
  })

  it("preserves only an eligible retry-refresh attempt, blocks old tokens, and waits for an explicit retry", async () => {
    const { h, attempt } = await authenticated()
    const old = await credential(h.runtime)
    const pending = h.runtime.credentials.renewRejected(old.identity)
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    expect(await pending).toMatchObject({ error: { recovery: "retry-refresh" } })
    expect(h.runtime.getSnapshot().status).toBe("recoverable-failure")
    expect(old.readAccessToken()).toBeNull()
    h.advance(1000)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(attempt.dispose).not.toHaveBeenCalled()
    const retry = h.runtime.actions.retryRefresh()
    attempt.renewals[1].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect(await retry).toEqual({ kind: "completed" })
    expect((await credential(h.runtime)).isCurrent()).toBe(true)
  })

  it("does not preserve retry-refresh when the adapter's handle was revoked", async () => {
    const { h, attempt, session } = await authenticated()
    const access = await credential(h.runtime)
    const pending = h.runtime.credentials.renewRejected(access.identity)
    session.revoke()
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    expect(await pending).toMatchObject({ error: { recovery: "fresh-sign-in" } })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it.each([0, 30, 60])(
    "retires a renewed credential with only %s seconds instead of looping",
    async (remaining) => {
      const { h, attempt } = await authenticated()
      const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
      attempt.renewals[0].resolve({
        kind: "authenticated",
        session: attempt.own(h.session(remaining)),
      })
      expect(await pending).toMatchObject({ error: { recovery: "fresh-sign-in" } })
      expect(attempt.refresh).toHaveBeenCalledTimes(1)
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
    },
  )

  it("rejects malformed or revoked handles at use, without returning credentials", async () => {
    const { h, session, attempt } = await authenticated()
    session.setMetadata({ accessExpiresAt: Number.NaN, clockDrift: 0, teacherHint: true })
    expect(await h.runtime.credentials.acquire()).toMatchObject({
      error: { code: "invalid-session" },
    })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    const other = await authenticated()
    const old = await credential(other.h.runtime)
    other.session.revoke()
    expect(old.readAccessToken()).toBeNull()
    expect(other.attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it.each(["empty-token", "revoked", "malformed-metadata"] as const)(
    "rejects a returned %s session instead of publishing renewed credentials",
    async (kind) => {
      const { h, attempt } = await authenticated()
      const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
      const session =
        kind === "empty-token"
          ? new ControlledSession(
              { accessExpiresAt: h.now() / 1000 + 900, clockDrift: 0, teacherHint: true },
              "",
            )
          : h.session()
      if (kind === "revoked") session.revoke()
      if (kind === "malformed-metadata")
        session.setMetadata({ accessExpiresAt: Number.NaN, clockDrift: 0, teacherHint: true })
      attempt.renewals[0].resolve({ kind: "authenticated", session })
      expect(await pending).toMatchObject({
        error: { code: "invalid-session", recovery: "fresh-sign-in" },
      })
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      expect(h.runtime.getSnapshot().status).toBe("expired")
    },
  )

  it("retires an unexpected challenge during refresh without issuing speculative authentication calls", async () => {
    const { h, attempt } = await authenticated()
    const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
    attempt.renewals[0].resolve({ kind: "new-password-required", requiredAttributes: [] })
    expect(await pending).toMatchObject({ error: { code: "unsupported-challenge" } })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
    expect(attempt.completeNewPassword).not.toHaveBeenCalled()
  })

  it("never periodically renews and marks local expiry without disposing renewable credentials", async () => {
    const { h, attempt } = await authenticated()
    const old = await credential(h.runtime)
    h.advance(901_000)
    expect(h.runtime.getSnapshot()).toMatchObject({
      status: "expired",
      reason: "access-expired",
      recovery: "retry-refresh",
    })
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(attempt.dispose).not.toHaveBeenCalled()
    expect(old.readAccessToken()).toBeNull()
  })

  it.each(["logout", "timeout"] as const)(
    "settles every joined caller after refresh %s and ignores late completion",
    async (reason) => {
      const { h, attempt } = await authenticated()
      const old = await credential(h.runtime)
      const waiting = [
        h.runtime.credentials.renewRejected(old.identity),
        h.runtime.credentials.acquire(),
        h.runtime.credentials.acquire(),
      ]
      if (reason === "logout") h.runtime.actions.logout()
      else h.advance(AUTH_TIMING.refreshMs)
      const results = await Promise.all(waiting)
      expect(
        results.every((result) => result.kind === (reason === "logout" ? "obsolete" : "failure")),
      ).toBe(true)
      if (reason === "timeout")
        expect(results[0]).toMatchObject({ error: { code: "operation-timeout" } })
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
      attempt.renewals[0].resolve({ kind: "authenticated", session: h.session() })
      await Promise.resolve()
      expect(old.readAccessToken()).toBeNull()
      expect(h.runtime.getSnapshot().status).toBe(
        reason === "logout" ? "unauthenticated" : "expired",
      )
    },
  )

  it("a stale refresh completion/cleanup cannot remove B's newer flight", async () => {
    const first = await authenticated()
    const old = await credential(first.h.runtime)
    const oldPending = first.h.runtime.credentials.renewRejected(old.identity)
    const oldTimer = first.h.timers.findLast((timer) => timer.active)!
    first.h.advance(AUTH_TIMING.refreshMs)
    await oldPending
    const second = await authenticated(first.h)
    const current = await credential(first.h.runtime)
    const waiting = first.h.runtime.credentials.renewRejected(current.identity)
    oldTimer.callback()
    first.attempt.renewals[0].resolve(authFailure("refresh-rejected"))
    await Promise.resolve()
    const joined = first.h.runtime.credentials.acquire()
    expect(second.attempt.refresh).toHaveBeenCalledTimes(1)
    second.attempt.renewals[0].resolve({
      kind: "authenticated",
      session: second.attempt.own(first.h.session()),
    })
    expect((await waiting).kind).toBe("credential")
    expect((await joined).kind).toBe("credential")
  })

  it("checks refresh deadlines on point-of-use when timer delivery is suspended", async () => {
    const { h, attempt } = await authenticated()
    const access = await credential(h.runtime)
    const waiting = h.runtime.credentials.renewRejected(access.identity)
    h.advance(AUTH_TIMING.refreshMs, false)
    expect(access.readAccessToken()).toBeNull()
    expect(await waiting).toMatchObject({ error: { code: "operation-timeout" } })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it("checks the refresh deadline on result commit even when no timer callback was delivered", async () => {
    const { h, attempt } = await authenticated()
    const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
    h.advance(AUTH_TIMING.refreshMs, false)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    expect(await pending).toMatchObject({ error: { code: "operation-timeout" } })
    expect(attempt.dispose).toHaveBeenCalledTimes(1)
  })

  it("does not return a refresh result consumed after logout as a current capability", async () => {
    const { h, attempt } = await authenticated()
    const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
    attempt.renewals[0].resolve({ kind: "authenticated", session: attempt.own(h.session()) })
    await Promise.resolve()
    h.runtime.actions.logout()
    const result = await pending
    expect(result.kind === "credential" && result.credential.isCurrent()).toBe(false)
  })

  it("notifies the future protected-data invalidation boundary synchronously despite observer errors", async () => {
    const { h } = await authenticated()
    const access = await credential(h.runtime)
    const clearData = vi.fn(() => {
      expect(access.readAccessToken()).toBeNull()
    })
    h.runtime.subscribeInvalidation(() => {
      throw new Error("Synthetic observer failure")
    })
    const unsubscribe = h.runtime.subscribeInvalidation(clearData)
    h.runtime.actions.logout()
    expect(clearData).toHaveBeenCalledTimes(1)
    unsubscribe()
    h.runtime.actions.logout()
    expect(clearData).toHaveBeenCalledTimes(1)
    expect(h.timers.some((timer) => timer.active)).toBe(false)
  })

  it("contains adapter promise rejections without unhandled rejections", async () => {
    const h = harness()
    h.createAttempt.mockImplementationOnce(() => {
      throw new Error("Synthetic factory failure")
    })
    expect(await h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      error: { code: "authentication-unavailable" },
    })
    const value = await authenticated(h)
    value.attempt.refresh.mockRejectedValueOnce(new Error("Synthetic private rejection"))
    expect(await h.runtime.actions.retryRefresh()).toMatchObject({
      error: { recovery: "fresh-sign-in" },
    })
  })

  it("contains a late promise rejection from a retired refresh without invalidating its replacement", async () => {
    const { h, attempt } = await authenticated()
    let reject!: (reason: Error) => void
    attempt.refresh.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail
        }),
    )
    const pending = h.runtime.credentials.renewRejected((await credential(h.runtime)).identity)
    h.runtime.actions.logout()
    expect(await pending).toEqual({ kind: "obsolete" })
    const second = await authenticated(h)
    reject(new Error("Synthetic obsolete rejection"))
    await Promise.resolve()
    expect(second.attempt.dispose).not.toHaveBeenCalled()
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
  })

  it.each(["pagehide", "persisted-pageshow"] as const)(
    "invalidates on %s without persistence",
    async (event) => {
      const { h, attempt } = await authenticated()
      const access = await credential(h.runtime)
      window.dispatchEvent(
        event === "pagehide"
          ? new Event("pagehide")
          : new PageTransitionEvent("pageshow", { persisted: true }),
      )
      expect(h.runtime.getSnapshot()).toBe(UNAUTHENTICATED_SNAPSHOT)
      expect(access.readAccessToken()).toBeNull()
      expect(attempt.dispose).toHaveBeenCalledTimes(1)
    },
  )

  it("preserves sessions on client navigation, visibility changes and subscription unmount", async () => {
    const { h, attempt } = await authenticated()
    const unsubscribe = h.runtime.subscribe(() => {})
    unsubscribe()
    window.history.replaceState(null, "", "/register")
    window.dispatchEvent(new PopStateEvent("popstate"))
    document.dispatchEvent(new Event("visibilitychange"))
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }))
    expect(h.runtime.getSnapshot().status).toBe("authenticated")
    expect(attempt.dispose).not.toHaveBeenCalled()
    window.history.replaceState(null, "", "/")
  })

  it("keeps independent factory runtimes isolated and destroys lifecycle listeners idempotently", async () => {
    const first = await authenticated()
    const second = await authenticated()
    first.h.runtime.destroy()
    first.h.runtime.destroy()
    expect(first.attempt.dispose).toHaveBeenCalledTimes(1)
    expect(second.h.runtime.getSnapshot().status).toBe("authenticated")
    expect(second.attempt.dispose).not.toHaveBeenCalled()
    expect(await first.h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject(
      { error: { code: "browser-required" } },
    )
  })
})
