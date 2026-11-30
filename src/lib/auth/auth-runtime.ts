import { createCognitoAttempt } from "@/lib/auth/cognito-adapter"
import { authFailure } from "@/lib/auth/errors"
import { UNAUTHENTICATED_SNAPSHOT } from "@/lib/auth/runtime-types"
import type {
  AccessCredential,
  AuthActionResult,
  AuthActions,
  AuthRuntime,
  AuthRuntimeDependencies,
  AuthRuntimeError,
  AuthSnapshot,
  CredentialIdentity,
  CredentialResult,
  ProtectedDataInvalidationEpoch,
} from "@/lib/auth/runtime-types"
import type {
  AuthOutcome,
  CognitoAttempt,
  PrivateAuthSession,
  RequiredAttributeDescriptor,
  RequiredAttributeInput,
  SessionMetadata,
} from "@/lib/auth/types"

/** Application engineering defaults, not AWS configuration values. No periodic refresh. */
export const AUTH_TIMING = Object.freeze({
  signInMs: 30_000,
  completePasswordMs: 30_000,
  refreshMs: 60_000,
  challengeMs: 180_000,
  safetySeconds: 60,
})

const COMPLETED = Object.freeze({ kind: "completed" } as const)
const OBSOLETE = Object.freeze({ kind: "obsolete" } as const)
type Failure = Extract<AuthActionResult, { kind: "failure" }>
type ClockSample = { wall: number; elapsed: number }
type Operation = {
  kind: "sign-in" | "challenge" | "refresh"
  generation: symbol
  revision: number
  started: ClockSample
  deadline: ClockSample
  promise: Promise<AuthActionResult>
  finish(result: AuthActionResult): void
  cancelTimer(): void
}
type Challenge = {
  generation: symbol
  deadline: ClockSample
  attributes: readonly RequiredAttributeDescriptor[]
  cancelTimer(): void
}

/** Distinguishes a live flight from a settled failure/obsolete result. */
function isOperation(value: Operation | Failure | typeof OBSOLETE): value is Operation {
  return "promise" in value
}

function failure(
  code: AuthRuntimeError["code"],
  recovery: AuthRuntimeError["recovery"] = "fresh-sign-in",
): Failure {
  let message: string
  switch (code) {
    case "operation-timeout":
      message = "Authentication took too long. Sign in again."
      break
    case "challenge-expired":
      message = "The password challenge has ended. Sign in again."
      break
    case "credential-unavailable":
      message = "A usable session credential is not available."
      break
    default:
      message = authFailure(code, recovery).error.message
  }
  return Object.freeze({ kind: "failure", error: Object.freeze({ code, message, recovery }) })
}

class Identity implements CredentialIdentity {
  toJSON(): string {
    return "[CredentialIdentity]"
  }
}

class Credential implements AccessCredential {
  #identity: CredentialIdentity
  #read: () => string | null
  constructor(identity: CredentialIdentity, read: () => string | null) {
    this.#identity = identity
    this.#read = read
  }
  get identity(): CredentialIdentity {
    return this.#identity
  }
  isCurrent(): boolean {
    return this.#read() !== null
  }
  readAccessToken(): string | null {
    return this.#read()
  }
  toJSON(): string {
    return "[AccessCredential]"
  }
}

class Runtime implements AuthRuntime {
  #deps: AuthRuntimeDependencies
  #snapshot: AuthSnapshot = UNAUTHENTICATED_SNAPSHOT
  #listeners = new Set<() => void>()
  #invalidations = new Set<() => void>()
  #attempt: CognitoAttempt | null = null
  #session: PrivateAuthSession | null = null
  #operation: Operation | null = null
  #flight: Operation | null = null
  #challenge: Challenge | null = null
  #generation = Symbol()
  #revision = 0
  #protectedDataInvalidationEpoch: ProtectedDataInvalidationEpoch = Symbol()
  #expiredIdentity: CredentialIdentity | null = null
  #identity: CredentialIdentity | null = null
  #identities = new WeakMap<CredentialIdentity, { generation: symbol; revision: number }>()
  #blocked = false
  #cancelExpiry: (() => void) | null = null
  #destroyed = false
  #window: Window

  readonly actions: AuthActions
  readonly credentials: AuthRuntime["credentials"]

  constructor(dependencies: AuthRuntimeDependencies) {
    this.#deps = dependencies
    this.#window = window
    this.actions = Object.freeze({
      signIn: (email: string, password: string, options?: { readonly replace?: boolean }) =>
        this.#signIn(email, password, options?.replace === true),
      completeNewPassword: (password: string, attributes: readonly RequiredAttributeInput[]) =>
        this.#completePassword(password, attributes),
      cancelChallenge: () => {
        if (this.#challenge) this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE)
      },
      retryRefresh: () => this.#retryRefresh(),
      logout: () => this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE),
    })
    this.credentials = Object.freeze({
      acquire: () => this.#acquire(),
      renewRejected: (identity: CredentialIdentity) => this.#renewRejected(identity),
      isCurrent: (identity: CredentialIdentity) => this.#matches(identity),
      invalidateIfCurrent: (
        identity: CredentialIdentity,
        state: "expired" | "forbidden" = "expired",
      ) => {
        if (!this.#matches(identity)) return false
        this.#retire(
          state === "forbidden"
            ? { status: "forbidden" }
            : { status: "expired", reason: "session-ended", recovery: "fresh-sign-in" },
          OBSOLETE,
        )
        return true
      },
    })
    this.#window.addEventListener("pagehide", this.#pageHide)
    this.#window.addEventListener("pageshow", this.#pageShow)
  }

  getSnapshot = (): AuthSnapshot => this.#snapshot

  getProtectedDataInvalidationEpoch = (): ProtectedDataInvalidationEpoch =>
    this.#protectedDataInvalidationEpoch

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  subscribeInvalidation = (listener: () => void): (() => void) => {
    this.#invalidations.add(listener)
    return () => {
      this.#invalidations.delete(listener)
    }
  }

  destroy(): void {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE)
    this.#window.removeEventListener("pagehide", this.#pageHide)
    this.#window.removeEventListener("pageshow", this.#pageShow)
    this.#listeners.clear()
    this.#invalidations.clear()
  }

  #pageHide = (): void => {
    this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE)
  }
  #pageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE)
  }

  #notify(listeners: Set<() => void>): void {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        /* One observer must not prevent synchronous retirement/cleanup. */
      }
    }
  }

  #publish(snapshot: AuthSnapshot): void {
    // Only sanitized, explicitly constructed snapshots are serialized here, never sessions.
    if (JSON.stringify(snapshot) === JSON.stringify(this.#snapshot)) return
    this.#snapshot = Object.freeze(snapshot)
    this.#notify(this.#listeners)
  }

  #clock(): ClockSample {
    return { wall: this.#deps.now(), elapsed: this.#deps.monotonicNow() }
  }
  #deadline(started: ClockSample, ms: number): ClockSample {
    return { wall: started.wall + ms, elapsed: started.elapsed + ms }
  }
  #passed(deadline: ClockSample): boolean {
    return this.#deps.now() >= deadline.wall || this.#deps.monotonicNow() >= deadline.elapsed
  }
  #delay(deadline: ClockSample): number {
    return Math.max(
      0,
      Math.ceil(
        Math.min(deadline.wall - this.#deps.now(), deadline.elapsed - this.#deps.monotonicNow()),
      ),
    )
  }
  #browser(): boolean {
    return !this.#destroyed && typeof window !== "undefined" && window === this.#window
  }

  #current(operation: Operation): boolean {
    return (
      !this.#destroyed &&
      this.#operation === operation &&
      operation.generation === this.#generation &&
      (operation.kind !== "refresh" || operation.revision === this.#revision)
    )
  }

  #matches(identity: CredentialIdentity): boolean {
    const entry = this.#identities.get(identity)
    return (
      !this.#destroyed &&
      this.#identity === identity &&
      entry?.generation === this.#generation &&
      entry.revision === this.#revision
    )
  }

  #checkDeadlines(): void {
    if (this.#challenge && this.#passed(this.#challenge.deadline)) {
      const result = failure("challenge-expired")
      this.#retire(
        {
          status: "expired",
          reason: "challenge-expired",
          recovery: "fresh-sign-in",
          error: result.error,
        },
        result,
      )
    } else if (this.#operation && this.#passed(this.#operation.deadline)) {
      this.#timeout(this.#operation)
    }
  }

  #timeout(operation: Operation): void {
    if (!this.#current(operation)) return
    const result = failure("operation-timeout")
    this.#retire(
      {
        status: "expired",
        reason: "operation-timeout",
        recovery: "fresh-sign-in",
        error: result.error,
      },
      result,
    )
  }

  #retire(snapshot: AuthSnapshot, result: AuthActionResult): symbol {
    this.#generation = Symbol()
    const generation = this.#generation
    const operation = this.#operation
    const attempt = this.#attempt
    this.#operation = null
    this.#flight = null
    this.#attempt = null
    this.#session = null
    this.#identity = null
    this.#expiredIdentity = null
    this.#blocked = false
    operation?.cancelTimer()
    this.#challenge?.cancelTimer()
    this.#challenge = null
    this.#cancelExpiry?.()
    this.#cancelExpiry = null
    const changed = JSON.stringify(this.#snapshot) !== JSON.stringify(snapshot)
    this.#snapshot = changed ? Object.freeze(snapshot) : this.#snapshot
    try {
      attempt?.dispose()
    } catch {
      /* Runtime capabilities are already invalid even if an adapter fails disposal. */
    }
    operation?.finish(result)
    this.#notify(this.#invalidations)
    if (changed) this.#notify(this.#listeners)
    return generation
  }

  #begin(kind: Operation["kind"], ms: number): Operation {
    let finish!: Operation["finish"]
    const promise = new Promise<AuthActionResult>((resolve) => {
      finish = resolve
    })
    const started = this.#clock()
    const operation: Operation = {
      kind,
      started,
      generation: this.#generation,
      revision: this.#revision,
      deadline: this.#deadline(started, ms),
      promise,
      finish,
      cancelTimer: () => {},
    }
    this.#operation = operation
    const arm = () => {
      operation.cancelTimer = this.#deps.schedule(() => {
        if (!this.#current(operation)) return
        if (this.#passed(operation.deadline)) this.#timeout(operation)
        else arm()
      }, this.#delay(operation.deadline))
    }
    arm()
    return operation
  }

  #settle(operation: Operation, result: AuthActionResult): void {
    if (this.#operation !== operation || operation.generation !== this.#generation) return
    operation.cancelTimer()
    this.#operation = null
    if (this.#flight === operation) this.#flight = null
    operation.finish(result)
  }

  #invoke(operation: Operation, call: () => Promise<AuthOutcome>): void {
    if (!this.#current(operation)) return
    try {
      Promise.resolve(call()).then(
        (outcome) => {
          if (!this.#current(operation)) return
          this.#checkDeadlines()
          if (!this.#current(operation)) return
          try {
            this.#receive(operation, outcome)
          } catch {
            this.#terminal(failure("invalid-session"))
          }
        },
        () => {
          if (!this.#current(operation)) return
          this.#checkDeadlines()
          if (this.#current(operation))
            this.#terminal(
              failure(
                operation.kind === "refresh" ? "refresh-unavailable" : "authentication-unavailable",
              ),
            )
        },
      )
    } catch {
      if (this.#current(operation))
        this.#terminal(
          failure(
            operation.kind === "refresh" ? "refresh-unavailable" : "authentication-unavailable",
          ),
        )
    }
  }

  #terminal(result: Failure): void {
    const retired = failure(result.error.code, "fresh-sign-in")
    this.#retire(
      {
        status: "expired",
        reason: "session-ended",
        recovery: "fresh-sign-in",
        error: retired.error,
      },
      retired,
    )
  }

  #signIn(email: string, password: string, replace: boolean): Promise<AuthActionResult> {
    if (!this.#browser()) return Promise.resolve(failure("browser-required", "none"))
    this.#checkDeadlines()
    if (this.#operation && !replace)
      return Promise.resolve(failure("operation-in-progress", "wait"))
    const generation = this.#retire(UNAUTHENTICATED_SNAPSHOT, OBSOLETE)
    if (generation !== this.#generation || this.#destroyed) return Promise.resolve(OBSOLETE)
    try {
      this.#attempt = this.#deps.createAttempt()
    } catch {
      const result = failure("authentication-unavailable")
      this.#publish({ status: "recoverable-failure", error: result.error })
      return Promise.resolve(result)
    }
    const attempt = this.#attempt
    const operation = this.#begin("sign-in", AUTH_TIMING.signInMs)
    this.#publish({ status: "signing-in" })
    this.#invoke(operation, () => attempt.signIn(email, password))
    return operation.promise
  }

  #completePassword(
    password: string,
    attributes: readonly RequiredAttributeInput[],
  ): Promise<AuthActionResult> {
    if (!this.#browser()) return Promise.resolve(failure("browser-required", "none"))
    this.#checkDeadlines()
    if (this.#operation) return Promise.resolve(failure("operation-in-progress", "wait"))
    const challenge = this.#challenge
    const attempt = this.#attempt
    if (!challenge || !attempt) return Promise.resolve(failure("invalid-challenge"))
    const operation = this.#begin("challenge", AUTH_TIMING.completePasswordMs)
    this.#publish({
      status: "new-password-required",
      requiredAttributes: challenge.attributes,
      pending: true,
    })
    this.#invoke(operation, () => attempt.completeNewPassword(password, attributes))
    return operation.promise
  }

  #receive(operation: Operation, outcome: AuthOutcome): void {
    if (outcome.kind === "authenticated") {
      const info = this.#info(outcome.session)
      if (
        !info ||
        info.remaining <= (operation.kind === "refresh" ? AUTH_TIMING.safetySeconds : 0)
      ) {
        this.#terminal(failure("invalid-session"))
        return
      }
      this.#session = outcome.session
      this.#blocked = false
      this.#challenge?.cancelTimer()
      this.#challenge = null
      ++this.#revision
      const identity = Object.freeze(new Identity())
      this.#identity = identity
      this.#expiredIdentity = null
      this.#identities.set(identity, { generation: this.#generation, revision: this.#revision })
      this.#armExpiry(identity, info.remaining)
      this.#settle(operation, COMPLETED)
      this.#publish({ status: "authenticated", teacherHint: info.metadata.teacherHint })
      return
    }
    if (outcome.kind === "new-password-required" && operation.kind === "sign-in") {
      const attributes = Object.freeze(
        outcome.requiredAttributes.map(({ name, label, inputType }) =>
          Object.freeze({ name, label, inputType }),
        ),
      )
      const challenge: Challenge = {
        generation: this.#generation,
        deadline: this.#deadline(operation.started, AUTH_TIMING.challengeMs),
        attributes,
        cancelTimer: () => {},
      }
      this.#challenge = challenge
      const arm = () => {
        challenge.cancelTimer = this.#deps.schedule(() => {
          if (this.#challenge !== challenge || challenge.generation !== this.#generation) return
          if (this.#passed(challenge.deadline)) this.#checkDeadlines()
          else arm()
        }, this.#delay(challenge.deadline))
      }
      arm()
      this.#settle(operation, COMPLETED)
      this.#publish({
        status: "new-password-required",
        requiredAttributes: attributes,
        pending: false,
      })
      return
    }
    if (outcome.kind !== "failure") {
      this.#terminal(failure("unsupported-challenge"))
      return
    }
    // Reconstruct fixed safe messages; never copy raw/private payloads into snapshots.
    const result = failure(outcome.error.code, outcome.error.recovery)
    if (
      operation.kind === "challenge" &&
      result.error.code === "invalid-challenge" &&
      result.error.recovery === "retry-challenge" &&
      this.#challenge
    ) {
      this.#settle(operation, result)
      this.#publish({
        status: "new-password-required",
        requiredAttributes: this.#challenge.attributes,
        pending: false,
        error: result.error,
      })
    } else if (
      operation.kind === "refresh" &&
      result.error.code === "refresh-unavailable" &&
      result.error.recovery === "retry-refresh" &&
      this.#info()
    ) {
      // Durable before settlement/publication: nested recovery can obscure the failure snapshot,
      // but must never revive listing work or private pages from before this boundary.
      this.#protectedDataInvalidationEpoch = Symbol()
      this.#blocked = true
      this.#settle(operation, result)
      this.#publish({
        status: "recoverable-failure",
        error: result.error,
        teacherHint: this.#info()!.metadata.teacherHint,
      })
    } else if (operation.kind === "sign-in") {
      this.#retire({ status: "recoverable-failure", error: result.error }, result)
    } else this.#terminal(result)
  }

  #info(session = this.#session): { metadata: SessionMetadata; remaining: number } | null {
    try {
      const metadata = session?.metadata
      const token = session?.readAccessToken()
      if (
        !metadata ||
        !Number.isSafeInteger(metadata.accessExpiresAt) ||
        metadata.accessExpiresAt <= 0 ||
        !Number.isSafeInteger(metadata.clockDrift) ||
        typeof metadata.teacherHint !== "boolean" ||
        typeof token !== "string" ||
        token.trim() === ""
      )
        return null
      return {
        metadata,
        remaining: metadata.accessExpiresAt - (this.#deps.now() / 1000 - metadata.clockDrift),
      }
    } catch {
      return null
    }
  }

  /** Once per current credential identity; repeat reads must not retire post-boundary recovery. */
  #expireAccess(identity: CredentialIdentity): void {
    if (
      !this.#matches(identity) ||
      this.#expiredIdentity === identity ||
      this.#flight ||
      this.#blocked ||
      this.#operation
    )
      return
    this.#expiredIdentity = identity
    this.#protectedDataInvalidationEpoch = Symbol()
    this.#cancelExpiry?.()
    this.#cancelExpiry = null
    // Both the identity latch and durable boundary precede any reentrant recovery observer.
    this.#publish({ status: "expired", reason: "access-expired", recovery: "retry-refresh" })
  }

  #armExpiry(identity: CredentialIdentity, remaining: number): void {
    this.#cancelExpiry?.()
    this.#cancelExpiry = this.#deps.schedule(
      () => {
        if (!this.#matches(identity) || this.#flight || this.#blocked) return
        this.#cancelExpiry = null
        const info = this.#info()
        if (!info) {
          this.#terminal(failure("invalid-session"))
          return
        }
        if (info.remaining > 0) this.#armExpiry(identity, info.remaining)
        else this.#expireAccess(identity)
      },
      Math.max(0, Math.ceil(remaining * 1000)),
    )
  }

  #refresh(): Operation | Failure | typeof OBSOLETE {
    if (this.#flight && this.#current(this.#flight)) return this.#flight
    if (this.#operation) return failure("operation-in-progress", "wait")
    if (!this.#attempt || !this.#session) return failure("credential-unavailable")
    const info = this.#info()
    if (!info) {
      const result = failure("credential-unavailable")
      this.#terminal(result)
      return result
    }
    const generation = this.#generation
    if (info.remaining <= 0 && this.#identity) this.#expireAccess(this.#identity)
    // Expiry observers may synchronously start recovery or replace/retire the session.
    if (generation !== this.#generation || !this.#browser()) return OBSOLETE
    if (this.#flight && this.#current(this.#flight)) return this.#flight
    const attempt = this.#attempt
    const operation = this.#begin("refresh", AUTH_TIMING.refreshMs)
    this.#flight = operation
    this.#blocked = true
    // The old handle can be revoked before the adapter delivers its replacement.
    // Refresh already blocks its use; only the replacement needs an expiry timer.
    this.#cancelExpiry?.()
    this.#cancelExpiry = null
    this.#publish({ status: "refreshing", teacherHint: info.metadata.teacherHint })
    this.#invoke(operation, () => attempt.refresh())
    return operation
  }

  async #retryRefresh(): Promise<AuthActionResult> {
    if (!this.#browser()) return failure("browser-required", "none")
    this.#checkDeadlines()
    const operation = this.#refresh()
    return isOperation(operation) ? operation.promise : operation
  }

  #lease(identity: CredentialIdentity): AccessCredential {
    return new Credential(identity, () => {
      if (!this.#browser() || !this.#matches(identity)) return null
      this.#checkDeadlines()
      if (!this.#matches(identity) || this.#blocked || this.#flight) return null
      if (this.#expiredIdentity === identity) return null
      const info = this.#info()
      if (!info) {
        this.#terminal(failure("invalid-session"))
        return null
      }
      if (info.remaining <= 0) {
        this.#expireAccess(identity)
        return null
      }
      // A delayed consumer must reacquire through the asynchronous safety-window gate.
      if (info.remaining <= AUTH_TIMING.safetySeconds) return null
      try {
        const token = this.#session?.readAccessToken()
        if (typeof token === "string" && token.trim() !== "") return token
        this.#terminal(failure("invalid-session"))
        return null
      } catch {
        this.#terminal(failure("invalid-session"))
        return null
      }
    })
  }

  async #afterRefresh(operation: Operation, generation: symbol): Promise<CredentialResult> {
    const result = await operation.promise
    this.#checkDeadlines()
    if (generation !== this.#generation || this.#destroyed)
      return result.kind === "failure" ? result : OBSOLETE
    if (result.kind !== "completed") return result
    // No captured token survives an await; a new operation/revision may already exist.
    if (this.#flight || this.#blocked || !this.#identity) return OBSOLETE
    if (this.#expiredIdentity === this.#identity) return OBSOLETE
    const info = this.#info()
    if (!info || info.remaining <= AUTH_TIMING.safetySeconds) {
      const unavailable = failure("credential-unavailable")
      this.#terminal(unavailable)
      return unavailable
    }
    return { kind: "credential", credential: this.#lease(this.#identity) }
  }

  #acquire(): Promise<CredentialResult> {
    if (!this.#browser()) return Promise.resolve(failure("browser-required", "none"))
    this.#checkDeadlines()
    if (!this.#attempt || !this.#session || !this.#identity)
      return Promise.resolve(failure("credential-unavailable"))
    const generation = this.#generation
    // The adapter revokes the old handle before its refresh promise is delivered.
    // Join first: a revoked old handle during that hand-off is not a failed renewal.
    if (this.#flight && this.#current(this.#flight))
      return this.#afterRefresh(this.#flight, generation)
    const info = this.#info()
    if (!info) {
      const result = failure("invalid-session")
      this.#terminal(result)
      return Promise.resolve(result)
    }
    if (
      !this.#blocked &&
      !this.#flight &&
      this.#expiredIdentity !== this.#identity &&
      info.remaining > AUTH_TIMING.safetySeconds
    )
      return Promise.resolve({ kind: "credential", credential: this.#lease(this.#identity) })
    const operation = this.#refresh()
    return isOperation(operation)
      ? this.#afterRefresh(operation, generation)
      : Promise.resolve(operation)
  }

  #renewRejected(identity: CredentialIdentity): Promise<CredentialResult> {
    const entry = this.#identities.get(identity)
    // Never affect a newer lifecycle because an old request reports a failure.
    if (!entry || entry.generation !== this.#generation || !this.#browser())
      return Promise.resolve(OBSOLETE)
    this.#checkDeadlines()
    if (entry.generation !== this.#generation) return Promise.resolve(OBSOLETE)
    if (entry.revision !== this.#revision) return this.#acquire()
    const operation = this.#refresh()
    return isOperation(operation)
      ? this.#afterRefresh(operation, entry.generation)
      : Promise.resolve(operation)
  }
}

/** Factory for isolated tests; production uses the lazy per-document facade, never SSR state. */
export function createAuthRuntime(
  dependencies: Partial<AuthRuntimeDependencies> = {},
): AuthRuntime {
  if (typeof window === "undefined" || typeof window.document === "undefined")
    throw new Error("Authentication runtime is browser-only.")
  return new Runtime({
    createAttempt: dependencies.createAttempt ?? createCognitoAttempt,
    now: dependencies.now ?? (() => Date.now()),
    monotonicNow: dependencies.monotonicNow ?? dependencies.now ?? (() => performance.now()),
    schedule:
      dependencies.schedule ??
      ((callback, ms) => {
        const timer = setTimeout(callback, ms)
        return () => clearTimeout(timer)
      }),
  })
}
