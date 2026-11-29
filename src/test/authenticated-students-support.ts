import { expect, vi } from "vitest"
import { createAuthenticatedStudentsAdapter } from "@/lib/api/authenticated-students"
import type { AuthRuntime, AccessCredential } from "@/lib/auth/runtime-types"
import { ControlledSession, runtimeHarness } from "@/test/auth-runtime-support"
import { jsonResponse, SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD } from "@/test/auth-test-support"

export const API_ORIGIN = "https://api.example.test"
export const STUDENT = Object.freeze({
  studentId: "00000000-0000-4000-8000-000000000001",
  fullName: "Synthetic Student",
  group: "SYN-01",
  createdAt: "2026-11-28T12:00:00.000Z",
})
export const PAGE = Object.freeze({ items: [STUDENT], nextCursor: "opaque +/= &cursor" })

export function controlledPromise<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** Drain bounded microtask chains; never real sleep, timer polling or live networking. */
export async function flush() {
  for (let index = 0; index < 30; index++) await Promise.resolve()
}

export async function acquire(runtime: AuthRuntime): Promise<AccessCredential> {
  const result = await runtime.credentials.acquire()
  if (result.kind !== "credential") throw new Error("Expected synthetic credential")
  return result.credential
}

export function listingHarness() {
  const h = runtimeHarness()
  let elapsed = 0
  const timers: { active: boolean; at: number; callback(): void }[] = []
  const list = createAuthenticatedStudentsAdapter({
    getRuntime: () => h.runtime,
    now: h.now,
    monotonicNow: () => elapsed,
    schedule: (callback, delay) => {
      const timer = { active: true, at: elapsed + delay, callback }
      timers.push(timer)
      return () => {
        timer.active = false
      }
    },
  })
  return {
    h,
    timers,
    list,
    advance(ms: number, fire = true) {
      elapsed += ms
      h.advance(ms, fire)
      if (fire) {
        for (const timer of timers.filter((entry) => entry.active && entry.at <= elapsed)) {
          timer.active = false
          timer.callback()
        }
      }
    },
    async signIn(
      remaining = 900,
      teacherHint = true,
      token = "synthetic-access-original",
      drift = 0,
      replace = false,
    ) {
      const pending = h.runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD, { replace })
      const attempt = h.attempts.at(-1)!
      const session = attempt.own(
        new ControlledSession(
          {
            accessExpiresAt: h.now() / 1000 - drift + remaining,
            clockDrift: drift,
            teacherHint,
          },
          token,
        ),
      )
      attempt.signInResult.resolve({ kind: "authenticated", session })
      expect(await pending).toEqual({ kind: "completed" })
      return { attempt, session }
    },
    renew(attempt = h.attempts.at(-1)!, index = 0, token = "synthetic-access-replacement") {
      const session = attempt.own(
        new ControlledSession(
          {
            accessExpiresAt: h.now() / 1000 + 900,
            clockDrift: 0,
            teacherHint: true,
          },
          token,
        ),
      )
      attempt.renewals[index].resolve({ kind: "authenticated", session })
      return session
    },
  }
}

/** Explicit FIFO only; a missing synthetic fixture fails closed and fails the test. */
export function listingWire() {
  const queue: (() => Response | Promise<Response>)[] = []
  const unexpected: string[] = []
  const fetch = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async (url, init) => {
      const parsed = new URL(String(url))
      const fixture = queue.shift()
      if (
        parsed.origin !== API_ORIGIN ||
        parsed.pathname !== "/admin/students" ||
        init?.method !== "GET" ||
        !fixture
      ) {
        unexpected.push("unmatched synthetic listing request")
        throw new Error("Unmatched listing transport blocked")
      }
      return fixture()
    },
  )
  vi.stubGlobal("fetch", fetch)
  return {
    fetch,
    enqueue(response: Response | Promise<Response> | (() => Response | Promise<Response>)) {
      queue.push(typeof response === "function" ? response : () => response)
    },
    reply(body: unknown = PAGE, status = 200) {
      queue.push(() => jsonResponse(body, status))
    },
    header(index = 0) {
      return new Headers(fetch.mock.calls[index]?.[1]?.headers).get("Authorization")
    },
    assertComplete() {
      expect(unexpected).toEqual([])
      expect(queue).toHaveLength(0)
    },
  }
}
