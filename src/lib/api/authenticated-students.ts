import { getApiConfig } from "@/lib/config"
import { DEFAULT_TIMEOUT_MS } from "@/lib/api/client"
import { isApiError, validationError, type ApiErrorKind, type RetryAfterMs } from "@/lib/api/errors"
import {
  listStudents,
  validateListStudentsOptions,
  type ListStudentsOptions,
} from "@/lib/api/students"
import type { ListStudentsResponse, Student } from "@/lib/api/types"
import { getBrowserAuthRuntime } from "@/lib/auth/auth-store"
import type {
  AccessCredential,
  AuthRuntime,
  CredentialResult,
  ProtectedDataInvalidationEpoch,
} from "@/lib/auth/runtime-types"

/** INTERNAL: only the future listing controller consumes this module, never React/SSR. */
export interface StudentsPage {
  readonly items: readonly Student[]
  readonly nextCursor: string | null
}

declare const publicationBrand: unique symbol

/** No data/credentials are readable from the ticket or its serialized form. */
export interface GuardedStudentsPage {
  readonly kind: "page"
  readonly [publicationBrand]: true
  toJSON(): string
}

export type AuthenticatedStudentsResult =
  | GuardedStudentsPage
  | {
      readonly kind:
        "cancelled" | "obsolete" | "auth-required" | "auth-recovery-required" | "forbidden"
    }
  | {
      readonly kind: "failure"
      /** Internal controller metadata; deliberately outside the React-facing error. */
      readonly retryAfterMs?: RetryAfterMs
      readonly error: {
        readonly kind: ApiErrorKind | "browser-required"
        readonly status: number | null
      }
    }

const CANCELLED = Object.freeze({ kind: "cancelled" } as const)
const OBSOLETE = Object.freeze({ kind: "obsolete" } as const)
const AUTH_REQUIRED = Object.freeze({ kind: "auth-required" } as const)
const RECOVERY_REQUIRED = Object.freeze({ kind: "auth-recovery-required" } as const)
const FORBIDDEN = Object.freeze({ kind: "forbidden" } as const)

function failure(
  kind: ApiErrorKind | "browser-required",
  status: number | null = null,
  retryAfterMs?: RetryAfterMs,
): AuthenticatedStudentsResult {
  return Object.freeze({
    kind: "failure",
    error: Object.freeze({ kind, status }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  })
}

function apiFailure(error: unknown): AuthenticatedStudentsResult {
  return isApiError(error)
    ? failure(error.kind, error.status, error.retryAfterMs)
    : failure("network")
}

class PageTicket implements GuardedStudentsPage {
  readonly kind = "page"
  declare readonly [publicationBrand]: true
  toJSON(): string {
    return "[GuardedStudentsPage]"
  }
}

const publications = new WeakMap<GuardedStudentsPage, { current(): boolean; page: StudentsPage }>()

/**
 * INTERNAL publication boundary. Call synchronously immediately before the controller commits,
 * with NO await between this read and the commit. Null means discard, never publish/cache.
 * Normal adapter cleanup does not revoke a ticket; cancellation, replacement or unusability does.
 */
export function readStudentsPageForPublication(ticket: GuardedStudentsPage): StudentsPage | null {
  const entry = publications.get(ticket)
  if (!entry) return null
  if (!entry.current()) {
    publications.delete(ticket)
    return null
  }
  return entry.page
}

/** Internal test seam, not a UI/runtime accessor. Defaults have no import-time side effects. */
interface AdapterDependencies {
  getRuntime(): AuthRuntime | null
  list(accessToken: string, options: ListStudentsOptions): Promise<ListStudentsResponse>
  now(): number
  monotonicNow(): number
  schedule(callback: () => void, ms: number): () => void
}

type RequestLifetime = {
  wall: number
  elapsed: number
  controller: AbortController
  cancelTimer(): void
}
type GetOutcome = { request: RequestLifetime } & (
  { kind: "page"; page: ListStudentsResponse } | { kind: "error"; error: unknown }
)

/** Every instance owns an explicit private identity; no shared listing state or retry loop. */
class ListingOperation {
  #identity = { completed: false, retired: false }
  #working: object | null = this.#identity
  #document = window.document
  #runtime: AuthRuntime
  #protectedDataInvalidationEpoch: ProtectedDataInvalidationEpoch
  #deps: AdapterDependencies
  #options: ListStudentsOptions
  #timeoutMs: number
  #request: RequestLifetime | null = null
  #unsubscribeInvalidation: (() => void) | null = null
  #unsubscribeState: (() => void) | null = null
  #selfInvalidation: "expired" | "forbidden" | null = null
  #selfInvalidationSeen = false
  #resolve: ((result: AuthenticatedStudentsResult) => void) | null = null

  constructor(runtime: AuthRuntime, deps: AdapterDependencies, options: ListStudentsOptions) {
    this.#runtime = runtime
    this.#protectedDataInvalidationEpoch = runtime.getProtectedDataInvalidationEpoch()
    this.#deps = deps
    this.#options = options
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  start(): Promise<AuthenticatedStudentsResult> {
    const result = new Promise<AuthenticatedStudentsResult>((resolve) => {
      this.#resolve = resolve
    })
    // Register ALL retirement/cancellation boundaries before the first acquire/await.
    this.#unsubscribeInvalidation = this.#runtime.subscribeInvalidation(() => {
      if (this.#selfInvalidation && !this.#selfInvalidationSeen) {
        this.#selfInvalidationSeen = true
        if (this.#runtime.getSnapshot().status === this.#selfInvalidation) return
      }
      const snapshot = this.#runtime.getSnapshot()
      this.#finish(snapshot.status === "expired" ? AUTH_REQUIRED : OBSOLETE)
    })
    this.#unsubscribeState = this.#runtime.subscribe(() => {
      if (!this.#alive(this.#identity)) return
      // Latch failure synchronously for ALL pending listing consumers, including late 401s.
      // acquire/renewRejected can otherwise initiate another flight from a blocked session.
      if (this.#runtime.getSnapshot().status === "recoverable-failure") {
        this.#finish(this.#authGate() ?? AUTH_REQUIRED)
      }
    })
    this.#options.signal?.addEventListener("abort", this.#abort, { once: true })
    if (this.#alive(this.#identity)) {
      void this.#run(this.#identity).catch(() => this.#finish(failure("network")))
    }
    return result
  }

  #abort = (): void => this.#finish(CANCELLED)

  #alive(identity: object): boolean {
    if (this.#working !== identity) return false
    if (this.#options.signal?.aborted) this.#finish(CANCELLED)
    else if (typeof window === "undefined" || window.document !== this.#document)
      this.#finish(OBSOLETE)
    else if (
      this.#runtime.getProtectedDataInvalidationEpoch() !== this.#protectedDataInvalidationEpoch
    )
      this.#finish(
        this.#runtime.getSnapshot().status === "recoverable-failure"
          ? (this.#authGate() ?? AUTH_REQUIRED)
          : OBSOLETE,
      )
    return this.#working === identity
  }

  #authGate(): AuthenticatedStudentsResult | null {
    const snapshot = this.#runtime.getSnapshot()
    switch (snapshot.status) {
      case "authenticated":
      case "refreshing":
        return null
      case "expired":
        return snapshot.reason === "access-expired" && snapshot.recovery === "retry-refresh"
          ? null
          : AUTH_REQUIRED
      case "recoverable-failure":
        return snapshot.error.recovery === "retry-refresh" ? RECOVERY_REQUIRED : AUTH_REQUIRED
      case "forbidden":
        return FORBIDDEN
      default:
        return AUTH_REQUIRED
    }
  }

  #ready(identity: object): boolean {
    if (!this.#alive(identity)) return false
    const blocked = this.#authGate()
    if (blocked) this.#finish(blocked)
    else {
      try {
        getApiConfig()
      } catch {
        this.#finish(failure("configuration"))
      }
    }
    return this.#alive(identity)
  }

  #credential(identity: object, result: CredentialResult): AccessCredential | null {
    if (!this.#ready(identity)) return null
    if (result.kind === "credential") return result.credential
    this.#finish(
      result.kind === "obsolete"
        ? OBSOLETE
        : result.error.recovery === "retry-refresh"
          ? RECOVERY_REQUIRED
          : AUTH_REQUIRED,
    )
    return null
  }

  #usable(credential: AccessCredential): boolean {
    return this.#runtime.credentials.isCurrent(credential.identity) && credential.isCurrent()
  }

  #passed(request: RequestLifetime): boolean {
    return this.#deps.now() >= request.wall || this.#deps.monotonicNow() >= request.elapsed
  }

  #get(identity: object, credential: AccessCredential): Promise<GetOutcome> | null {
    if (!this.#ready(identity) || !this.#usable(credential) || !this.#alive(identity)) return null
    const request: RequestLifetime = {
      wall: this.#deps.now() + this.#timeoutMs,
      elapsed: this.#deps.monotonicNow() + this.#timeoutMs,
      controller: new AbortController(),
      cancelTimer: () => {},
    }
    this.#request = request
    const arm = () => {
      request.cancelTimer = this.#deps.schedule(
        () => {
          if (this.#request !== request || !this.#alive(identity)) return
          if (this.#passed(request)) this.#finish(failure("timeout"))
          else arm()
        },
        Math.max(
          0,
          Math.min(request.wall - this.#deps.now(), request.elapsed - this.#deps.monotonicNow()),
        ),
      )
    }
    arm()
    // Keep the copied token out of async operation frames and long-lived callbacks.
    const pending = dispatch(
      this.#deps,
      credential,
      {
        ...this.#options,
        signal: request.controller.signal,
        timeoutMs: this.#timeoutMs,
      },
      () => this.#alive(identity),
    )
    if (!pending) {
      request.cancelTimer()
      this.#request = null
      return null
    }
    return pending.then(
      (page) => ({ kind: "page", page, request }),
      (error: unknown) => ({ kind: "error", error, request }),
    )
  }

  #receive(identity: object, outcome: GetOutcome): boolean {
    if (!this.#alive(identity) || this.#request !== outcome.request) return false
    // Includes response-body work and the await gap, even with delayed/suspended timers.
    if (this.#passed(outcome.request)) {
      this.#finish(failure("timeout"))
      return false
    }
    outcome.request.cancelTimer()
    this.#request = null
    return this.#ready(identity)
  }

  async #run(identity: object): Promise<void> {
    if (!this.#ready(identity)) return
    let credential = this.#credential(identity, await this.#runtime.credentials.acquire())
    if (!credential) return
    let initial = this.#get(identity, credential)
    if (!initial && this.#ready(identity)) {
      // One bounded reacquisition, only while the original lifecycle is still alive.
      credential = this.#credential(identity, await this.#runtime.credentials.acquire())
      if (!credential) return
      initial = this.#get(identity, credential)
    }
    if (!initial) {
      this.#finish(OBSOLETE)
      return
    }
    const first = await initial
    if (!this.#receive(identity, first)) return
    if (
      first.kind !== "error" ||
      !isApiError(first.error) ||
      first.error.kind !== "http" ||
      first.error.status !== 401
    ) {
      this.#complete(identity, credential, first)
      return
    }
    // Delayed first 401s may legitimately name a superseded revision. The runtime
    // authenticates its generation, joins a flight or reuses the accepted replacement.
    if (!this.#ready(identity)) return
    const renewed = this.#credential(
      identity,
      await this.#runtime.credentials.renewRejected(credential.identity),
    )
    if (!renewed) return
    const replay = this.#get(identity, renewed)
    if (!replay) {
      this.#finish(OBSOLETE)
      return
    }
    const second = await replay
    if (this.#receive(identity, second)) this.#complete(identity, renewed, second)
  }

  #complete(identity: object, credential: AccessCredential, outcome: GetOutcome): void {
    if (!this.#alive(identity)) return
    if (outcome.kind === "error") {
      if (isApiError(outcome.error) && outcome.error.kind === "http") {
        if (outcome.error.status === 403 || outcome.error.status === 401) {
          this.#invalidate(credential, outcome.error.status === 403 ? "forbidden" : "expired")
          return
        }
      }
      this.#finish(this.#usable(credential) ? apiFailure(outcome.error) : OBSOLETE)
      return
    }
    if (!this.#usable(credential) || !this.#alive(identity)) {
      this.#finish(OBSOLETE)
      return
    }
    const page: StudentsPage = Object.freeze({
      items: Object.freeze(
        outcome.page.items.map(({ studentId, fullName, group, createdAt }) =>
          Object.freeze({ studentId, fullName, group, createdAt }),
        ),
      ),
      nextCursor: outcome.page.nextCursor,
    })
    const ticket = Object.freeze(new PageTicket())
    if (!this.#alive(identity)) return
    const operation = this.#identity
    const runtime = this.#runtime
    const ownerDocument = this.#document
    const signal = this.#options.signal
    const protectedDataInvalidationEpoch = this.#protectedDataInvalidationEpoch
    publications.set(ticket, {
      page,
      current: () =>
        operation.completed &&
        !operation.retired &&
        !signal?.aborted &&
        typeof window !== "undefined" &&
        window.document === ownerDocument &&
        runtime.getProtectedDataInvalidationEpoch() === protectedDataInvalidationEpoch &&
        runtime.credentials.isCurrent(credential.identity) &&
        credential.isCurrent() &&
        runtime.getProtectedDataInvalidationEpoch() === protectedDataInvalidationEpoch,
    })
    this.#finish(ticket)
  }

  #invalidate(credential: AccessCredential, state: "expired" | "forbidden"): void {
    this.#selfInvalidation = state
    const invalidated = this.#runtime.credentials.invalidateIfCurrent(credential.identity, state)
    this.#selfInvalidation = null
    // Self-retirement must not erase the required safe HTTP outcome. An unrelated,
    // reentrant retirement still wins through the normal invalidation listener.
    this.#finish(invalidated ? (state === "forbidden" ? FORBIDDEN : AUTH_REQUIRED) : OBSOLETE)
  }

  #finish(result: AuthenticatedStudentsResult): void {
    if (!this.#working) return
    if (this.#options.signal?.aborted) result = CANCELLED
    else if (typeof window === "undefined" || window.document !== this.#document) result = OBSOLETE
    else if (this.#request && this.#passed(this.#request)) result = failure("timeout")
    this.#working = null
    this.#identity.completed = result.kind === "page"
    this.#identity.retired = result.kind !== "page"
    const request = this.#request
    this.#request = null
    request?.cancelTimer()
    this.#unsubscribeInvalidation?.()
    this.#unsubscribeState?.()
    this.#unsubscribeInvalidation = null
    this.#unsubscribeState = null
    this.#options.signal?.removeEventListener("abort", this.#abort)
    request?.controller.abort()
    const resolve = this.#resolve
    this.#resolve = null
    resolve?.(result)
  }
}

/** No await between the capability read and the one-request transport invocation. */
function dispatch(
  deps: AdapterDependencies,
  credential: AccessCredential,
  options: ListStudentsOptions,
  current: () => boolean,
): Promise<ListStudentsResponse> | null {
  const token = credential.readAccessToken()
  return token === null || !current() ? null : deps.list(token, options)
}

export function createAuthenticatedStudentsAdapter(
  dependencies: Partial<AdapterDependencies> = {},
) {
  const deps: AdapterDependencies = {
    getRuntime: getBrowserAuthRuntime,
    list: listStudents,
    now: () => Date.now(),
    monotonicNow: () => performance.now(),
    schedule: (callback, ms) => {
      const timer = setTimeout(callback, ms)
      return () => clearTimeout(timer)
    },
    ...dependencies,
  }
  return function listAuthenticatedStudents(
    options: ListStudentsOptions = {},
  ): Promise<AuthenticatedStudentsResult> {
    if (typeof window === "undefined" || typeof window.document === "undefined")
      return Promise.resolve(failure("browser-required"))
    if (options.signal?.aborted) return Promise.resolve(CANCELLED)
    // Snapshot inputs once so mutation during acquisition/renewal cannot change the replay.
    const captured = Object.freeze({
      limit: options.limit,
      cursor: options.cursor,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    })
    try {
      validateListStudentsOptions(captured)
      const timeoutMs = captured.timeoutMs ?? DEFAULT_TIMEOUT_MS
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647)
        throw validationError("timeoutMs must be a finite positive timer duration.")
      getApiConfig()
    } catch (error) {
      return Promise.resolve(apiFailure(error))
    }
    const runtime = deps.getRuntime()
    return runtime
      ? new ListingOperation(runtime, deps, captured).start()
      : Promise.resolve(failure("browser-required"))
  }
}

/** Lazy browser execution only. Importing this function never acquires a runtime or credential. */
export const listAuthenticatedStudents = createAuthenticatedStudentsAdapter()
