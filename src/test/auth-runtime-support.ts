import { vi } from "vitest"
import { createAuthRuntime } from "@/lib/auth/auth-runtime"
import type {
  AuthOutcome,
  CognitoAttempt,
  PrivateAuthSession,
  RequiredAttributeInput,
  SessionMetadata,
} from "@/lib/auth/types"
import { deferred } from "@/test/auth-test-support"

/** Synthetic-only, deliberately independent of SDK behavior. Actual-SDK tests are separate. */
export class ControlledSession implements PrivateAuthSession {
  #token: string | null
  #metadata: SessionMetadata | null
  constructor(metadata: SessionMetadata, token = "synthetic-runtime-access") {
    this.#metadata = metadata
    this.#token = token
  }
  get metadata(): SessionMetadata | null {
    return this.#metadata
  }
  readAccessToken(): string | null {
    return this.#token
  }
  toJSON(): string {
    return "[SyntheticPrivateSession]"
  }
  revoke(): void {
    this.#token = null
    this.#metadata = null
  }
  setMetadata(metadata: SessionMetadata): void {
    this.#metadata = metadata
  }
}

export class ControlledAttempt implements CognitoAttempt {
  readonly signInResult = deferred<AuthOutcome>()
  readonly completions: ReturnType<typeof deferred<AuthOutcome>>[] = []
  readonly renewals: ReturnType<typeof deferred<AuthOutcome>>[] = []
  readonly sessions: ControlledSession[] = []
  readonly signIn = vi.fn<(email: string, password: string) => Promise<AuthOutcome>>(
    () => this.signInResult.promise,
  )
  readonly completeNewPassword = vi.fn<
    (password: string, attributes: readonly RequiredAttributeInput[]) => Promise<AuthOutcome>
  >(() => {
    const completion = deferred<AuthOutcome>()
    this.completions.push(completion)
    return completion.promise
  })
  readonly refresh = vi.fn<() => Promise<AuthOutcome>>(() => {
    const renewal = deferred<AuthOutcome>()
    this.renewals.push(renewal)
    return renewal.promise
  })
  readonly dispose = vi.fn(() => {
    for (const session of this.sessions) session.revoke()
  })
  own(session: ControlledSession): ControlledSession {
    this.sessions.push(session)
    return session
  }
}

export function controlledAttempts() {
  const attempts: ControlledAttempt[] = []
  const createAttempt = vi.fn(() => {
    const attempt = new ControlledAttempt()
    attempts.push(attempt)
    return attempt
  })
  return { attempts, createAttempt }
}

export function runtimeHarness() {
  let wall = 1_800_000_000_000
  let elapsed = 0
  const timers: { active: boolean; at: number; callback(): void }[] = []
  const adapters = controlledAttempts()
  const runtime = createAuthRuntime({
    createAttempt: adapters.createAttempt,
    now: () => wall,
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
    runtime,
    timers,
    ...adapters,
    now: () => wall,
    advance(ms: number, fire = true) {
      wall += ms
      elapsed += ms
      if (!fire) return
      for (let iterations = 0; iterations < 100; iterations++) {
        const due = timers.find((timer) => timer.active && timer.at <= elapsed)
        if (!due) return
        due.active = false
        due.callback()
      }
      throw new Error("Unexpected repeating authentication timer")
    },
    moveWall(ms: number) {
      wall += ms
    },
    session(remaining = 900, drift = 0, teacherHint = true) {
      return new ControlledSession({
        accessExpiresAt: wall / 1000 - drift + remaining,
        clockDrift: drift,
        teacherHint,
      })
    },
  }
}
