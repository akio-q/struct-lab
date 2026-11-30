import {
  listAuthenticatedStudents,
  readStudentsPageForPublication,
  type AuthenticatedStudentsResult,
  type StudentsPage,
} from "@/lib/api/authenticated-students"
import type { Student } from "@/lib/api/types"
import { getBrowserAuthRuntime } from "@/lib/auth/auth-store"
import type {
  AuthRuntime,
  AuthSnapshot,
  ProtectedDataInvalidationEpoch,
} from "@/lib/auth/runtime-types"

export const STUDENTS_PAGE_SIZE = 20

/** Presentation identity, not a student/session/page identity. Duplicate student IDs stay distinct. */
export interface StudentListingRow extends Student {
  readonly rowKey: string
}

export type StudentListingError = Extract<AuthenticatedStudentsResult, { kind: "failure" }>["error"]

type ViewData = {
  readonly rows: readonly StudentListingRow[]
  readonly hasMore: boolean
  readonly retryPhase?:
    | "waiting"
    | "retry-ready"
    | "exhausted-wait"
    | "restart-ready"
    | "extended-wait"
    | "renewed-but-waiting"
    | "explicit-initial-load-ready"
}

export type StudentListingSnapshot = ViewData &
  (
    | {
        readonly status:
          | "idle"
          | "unauthenticated"
          | "loading-initial"
          | "ready"
          | "loading-more"
          | "empty"
          | "empty-more"
          | "forbidden"
          | "auth-required"
          | "auth-recovery-required"
          | "recovering"
          | "refreshing"
      }
    | { readonly status: "error"; readonly error: StudentListingError; readonly retryable: boolean }
  )

/** Void results deliberately expose no adapter ticket, cursor or authentication capability. */
export interface StudentListingActions {
  loadInitial(): void
  loadMore(): void
  retry(): void
  restart(): void
  retryRenewal(): void
  cancel(): void
}

/** INTERNAL owner interface. The hook exposes only snapshot + actions, not this store. */
export interface StudentListingController {
  getSnapshot(): StudentListingSnapshot
  getServerSnapshot(): StudentListingSnapshot
  subscribe(listener: () => void): () => void
  /** One route owner. Repeated active calls are no-ops; cleanup belongs to its exact activation. */
  activate(): () => void
  readonly actions: StudentListingActions
}

// The controller cannot acquire/read credentials or destroy/log out the document runtime.
type ListingRuntime = Pick<
  AuthRuntime,
  "getSnapshot" | "getProtectedDataInvalidationEpoch" | "subscribe" | "subscribeInvalidation"
> & {
  readonly actions: Pick<AuthRuntime["actions"], "retryRefresh">
}
interface ControllerDependencies {
  getRuntime(): ListingRuntime | null
  list: typeof listAuthenticatedStudents
  readPage: typeof readStudentsPageForPublication
  monotonicNow(): number
  random(): number
  schedule(callback: () => void, delay: number): () => void
}
type Gate =
  | "usable"
  | "refreshing"
  | "unauthenticated"
  | "forbidden"
  | "auth-required"
  | "auth-recovery-required"
type PageRequest = { readonly mode: "initial" | "more"; readonly cursor?: string }
type GetAction = "activate" | "loadInitial" | "loadMore" | "retry" | "restart" | "renewed"
type Wait = { readonly started: number; readonly serverMs: number; readonly duration: number }
const MAX_RETRIES = 3
const MAX_LOCAL_MS = 8000
type Operation = {
  readonly epoch: number
  readonly controller: AbortController
} & (
  | { readonly kind: "listing"; readonly request: PageRequest; readonly action: GetAction }
  | { readonly kind: "recovery" }
)
type Activation = { readonly document: Document }

const EMPTY_ROWS: readonly StudentListingRow[] = Object.freeze([])
const IDLE: StudentListingSnapshot = Object.freeze({
  status: "idle",
  rows: EMPTY_ROWS,
  hasMore: false,
})
const FIRST_PAGE: PageRequest = Object.freeze({ mode: "initial" })
const noop = () => {}

function gateFor(snapshot: AuthSnapshot): Gate {
  switch (snapshot.status) {
    case "authenticated":
      return "usable"
    case "refreshing":
      return "refreshing"
    case "forbidden":
      return "forbidden"
    case "expired":
      return snapshot.recovery === "retry-refresh" ? "auth-recovery-required" : "auth-required"
    case "recoverable-failure":
      return snapshot.error.recovery === "retry-refresh"
        ? "auth-recovery-required"
        : "auth-required"
    default:
      return "unauthenticated"
  }
}

function retryable(error: StudentListingError): boolean {
  return (
    error.kind === "network" ||
    error.kind === "timeout" ||
    (error.kind === "http" &&
      (error.status === 429 ||
        (error.status !== null && error.status >= 500 && error.status <= 599)))
  )
}

function sameView(a: StudentListingSnapshot, b: StudentListingSnapshot): boolean {
  return (
    a.status === b.status &&
    a.rows === b.rows &&
    a.hasMore === b.hasMore &&
    a.retryPhase === b.retryPhase &&
    (a.status !== "error" ||
      (b.status === "error" &&
        a.error.kind === b.error.kind &&
        a.error.status === b.error.status &&
        a.retryable === b.retryable))
  )
}

class ListingController implements StudentListingController {
  #deps: ControllerDependencies
  #activation: Activation | null = null
  #runtime: ListingRuntime | null = null
  #lastAuth: AuthSnapshot | null = null
  #lastProtectedDataInvalidationEpoch: ProtectedDataInvalidationEpoch | null = null
  #gate: Gate = "unauthenticated"
  #epoch = 0
  #operation: Operation | null = null
  #rows = EMPTY_ROWS
  #cursor: string | null = null
  #loaded = false
  #rowSequence = 0
  #error: StudentListingError | null = null
  #sequence: { page: PageRequest; used: number } | null = null
  // Anonymous timing only. A renewable boundary can retain its server floor without its page.
  #wait: Wait | null = null
  #cancelWake: (() => void) | null = null
  #snapshot = IDLE
  #listeners = new Set<() => void>()
  #offInvalidation: (() => void) | null = null
  #offAuth: (() => void) | null = null
  readonly actions: StudentListingActions

  constructor(dependencies: ControllerDependencies) {
    this.#deps = dependencies
    this.actions = Object.freeze({
      loadInitial: () => this.#beginGet("loadInitial"),
      loadMore: () => this.#beginGet("loadMore"),
      retry: () => this.#beginGet("retry"),
      restart: () => this.#beginGet("restart"),
      retryRenewal: () => this.#recover(),
      cancel: () => {
        if (!this.#active() || !this.#operation) return
        const operation = this.#operation
        ++this.#epoch
        this.#operation = null
        this.#settleDiscard()
        this.#publish()
        operation.controller.abort()
      },
    })
  }

  getSnapshot = (): StudentListingSnapshot => this.#snapshot
  getServerSnapshot = (): StudentListingSnapshot => IDLE
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  activate = (): (() => void) => {
    if (typeof window === "undefined" || typeof window.document === "undefined") return noop
    if (this.#activation?.document === window.document) return noop
    if (this.#activation) {
      this.#deactivate(this.#activation)
      // A cleared-state observer may already have activated the replacement document.
      if (this.#activation) return noop
    }
    const activation: Activation = { document: window.document }
    this.#activation = activation
    ++this.#epoch
    this.#runtime = this.#deps.getRuntime()
    const runtime = this.#runtime
    if (runtime) {
      this.#lastProtectedDataInvalidationEpoch = runtime.getProtectedDataInvalidationEpoch()
      // Keep both subscriptions for the ENTIRE active route lifetime, including after GET cleanup.
      this.#offInvalidation = runtime.subscribeInvalidation(() => {
        if (this.#activation !== activation) return
        this.#lastAuth = runtime.getSnapshot()
        this.#lastProtectedDataInvalidationEpoch = runtime.getProtectedDataInvalidationEpoch()
        this.#clear(gateFor(this.#lastAuth))
      })
      this.#offAuth = runtime.subscribe(() => {
        if (this.#activation === activation) this.#syncAuth()
      })
      this.#syncAuth()
    } else this.#publish()
    const epoch = this.#epoch
    // Coalesce Strict Mode's synchronous setup-cleanup-setup before any adapter invocation.
    // This is a one-shot activation trigger, NOT an effect driven by auth snapshot changes.
    void Promise.resolve().then(() => {
      if (this.#activation === activation && this.#epoch === epoch) this.#beginGet("activate")
    })
    return () => {
      this.#deactivate(activation)
    }
  }

  #deactivate(activation: Activation): void {
    if (this.#activation !== activation) return
    this.#activation = null
    const offInvalidation = this.#offInvalidation
    const offAuth = this.#offAuth
    this.#offInvalidation = null
    this.#offAuth = null
    this.#runtime = null
    this.#lastAuth = null
    this.#lastProtectedDataInvalidationEpoch = null
    offInvalidation?.()
    offAuth?.()
    this.#clear("unauthenticated")
  }

  #active(): boolean {
    if (!this.#activation) return false
    if (typeof window === "undefined" || window.document !== this.#activation.document) {
      this.#deactivate(this.#activation)
      return false
    }
    return true
  }

  #syncAuth(): void {
    const runtime = this.#runtime
    if (!runtime) return
    const snapshot = runtime.getSnapshot()
    const protectedDataInvalidationEpoch = runtime.getProtectedDataInvalidationEpoch()
    if (protectedDataInvalidationEpoch !== this.#lastProtectedDataInvalidationEpoch) {
      // Mark processed BEFORE notifying/aborting. Nested observers may start legitimate new
      // work; the remainder of an older notification must not clear that work a second time.
      this.#lastProtectedDataInvalidationEpoch = protectedDataInvalidationEpoch
      this.#lastAuth = snapshot
      // A nested recovery listener may already have replaced the expired view with refreshing.
      this.#clear(gateFor(snapshot), "renewable")
      return
    }
    if (snapshot === this.#lastAuth) return
    this.#lastAuth = snapshot
    const gate = gateFor(snapshot)
    if (gate !== "usable" && gate !== "refreshing")
      this.#clear(gate, gate === "auth-recovery-required" ? "renewable" : "retire")
    else {
      this.#gate = gate
      this.#publish()
    }
  }

  #canRequest(): boolean {
    if (!this.#active()) return false
    const epoch = this.#epoch
    this.#syncAuth()
    return this.#active() && this.#epoch === epoch && this.#gate === "usable"
  }

  #current(operation: Operation): boolean {
    return (
      this.#active() &&
      this.#operation === operation &&
      this.#epoch === operation.epoch &&
      !operation.controller.signal.aborted
    )
  }

  /** Commit cleared state BEFORE notifying/aborting: reentrant observers see no protected data. */
  #clear(gate: Gate, reason: "retire" | "renewable" | "rejected-page" = "retire"): void {
    ++this.#epoch
    const operation = this.#operation
    this.#operation = null
    this.#gate = gate
    this.#rows = EMPTY_ROWS
    this.#cursor = null
    this.#loaded = false
    this.#error = null
    const wait = this.#wait
    if (reason === "rejected-page" && this.#sequence) {
      // A failed publication is not a commit. Drop the old page and cursor, not the charge.
      this.#sequence = { page: FIRST_PAGE, used: this.#sequence.used }
      this.#error = Object.freeze({ kind: "invalid-response", status: null })
      this.#backoff(this.#sequence.used, wait ? this.#remaining(wait, wait.serverMs) : 0)
    } else {
      this.#sequence = null
      this.#setWait(
        reason === "renewable" && wait && this.#remaining(wait, wait.serverMs) > 0
          ? { ...wait, duration: wait.serverMs }
          : null,
      )
    }
    this.#publish()
    operation?.controller.abort()
  }

  #remaining(wait: Wait, duration = wait.duration): number {
    return Math.max(0, duration - (this.#deps.monotonicNow() - wait.started))
  }

  #setWait(wait: Wait | null): void {
    this.#cancelWake?.()
    this.#cancelWake = null
    this.#wait = wait
    if (!wait || !Number.isFinite(wait.duration)) return
    const owner = this.#activation
    const arm = () => {
      const left = this.#remaining(wait)
      if (left <= 0) return
      const cancel = this.#deps.schedule(
        () => {
          if (
            this.#cancelWake !== cancel ||
            this.#wait !== wait ||
            this.#activation !== owner ||
            typeof window === "undefined" ||
            owner?.document !== window.document
          )
            return
          this.#cancelWake = null
          arm() // Early delivery or a wait longer than one native timer.
          this.#publish()
        },
        Math.min(2147483647, Math.ceil(left)),
      )
      this.#cancelWake = cancel
    }
    arm()
  }

  #phase(): ViewData["retryPhase"] {
    const wait = this.#wait
    if (!wait) return undefined
    if (wait.duration === Infinity) return "extended-wait"
    const waiting = this.#remaining(wait) > 0
    if (!this.#sequence) return waiting ? "renewed-but-waiting" : "explicit-initial-load-ready"
    if (this.#sequence.used === MAX_RETRIES) return waiting ? "exhausted-wait" : "restart-ready"
    return waiting ? "waiting" : "retry-ready"
  }

  #acceptFailure(
    request: PageRequest,
    result: Extract<AuthenticatedStudentsResult, { kind: "failure" }>,
  ): void {
    this.#error = Object.freeze({ kind: result.error.kind, status: result.error.status })
    if (!retryable(this.#error)) {
      if (this.#sequence?.used === MAX_RETRIES) {
        const wait = this.#wait
        this.#backoff(MAX_RETRIES, wait ? this.#remaining(wait, wait.serverMs) : 0)
      } else {
        // Any preceding floor elapsed before this retry was admitted. Ordinary Refresh only.
        this.#sequence = null
        this.#setWait(null)
      }
      return
    }
    this.#sequence ??= { page: request, used: 0 }
    const serverMs = result.retryAfterMs === "beyond-range" ? Infinity : (result.retryAfterMs ?? 0)
    this.#backoff(this.#sequence.used, serverMs)
  }

  #backoff(used: number, serverMs: number): void {
    const base = Math.min(MAX_LOCAL_MS, 1000 * 2 ** used)
    const local =
      used === MAX_RETRIES || serverMs === Infinity
        ? MAX_LOCAL_MS
        : Math.min(
            MAX_LOCAL_MS,
            base + Math.floor(this.#deps.random() * (1 + Math.floor(base / 4))),
          )
    this.#setWait({
      started: this.#deps.monotonicNow(),
      serverMs,
      duration: Math.max(local, serverMs),
    })
  }

  #settleDiscard(): void {
    // A cancellation/obsolete result is not another failure or a successful page.
    // Keep the already charged reservation and last accepted error, without drawing jitter.
    if (this.#sequence?.used === MAX_RETRIES)
      this.#setWait({ started: this.#deps.monotonicNow(), serverMs: 0, duration: MAX_LOCAL_MS })
  }

  #view(): StudentListingSnapshot {
    if (!this.#activation) return IDLE
    if (this.#operation?.kind === "recovery")
      return { status: "recovering", rows: EMPTY_ROWS, hasMore: false }
    if (this.#gate !== "usable") return { status: this.#gate, rows: EMPTY_ROWS, hasMore: false }
    const data = { rows: this.#rows, hasMore: this.#loaded && this.#cursor !== null }
    if (this.#operation?.kind === "listing")
      return {
        ...data,
        status: this.#operation.request.mode === "initial" ? "loading-initial" : "loading-more",
      }
    const retryPhase = this.#phase()
    if (this.#error)
      return {
        ...data,
        status: "error",
        error: this.#error,
        retryable: retryPhase === "retry-ready",
        ...(retryPhase && { retryPhase }),
      }
    if (!this.#loaded) return retryPhase ? { ...IDLE, retryPhase } : IDLE
    return {
      ...data,
      status: this.#rows.length ? "ready" : this.#cursor === null ? "empty" : "empty-more",
    }
  }

  #publish(): void {
    const snapshot = this.#view()
    if (sameView(this.#snapshot, snapshot)) return
    this.#snapshot = Object.freeze(snapshot)
    for (const listener of [...this.#listeners]) {
      try {
        listener()
      } catch {
        /* One consumer cannot block security cleanup or another observer. */
      }
    }
  }

  #beginGet(action: GetAction): void {
    if (!this.#canRequest()) return
    const previous = this.#operation
    if (
      previous &&
      (action !== "restart" ||
        previous.kind === "recovery" ||
        previous.action === "restart" ||
        this.#sequence)
    )
      return
    const phase = this.#phase()
    let request = FIRST_PAGE
    switch (action) {
      case "retry":
        if (phase !== "retry-ready" || !this.#sequence) return
        request = this.#sequence.page
        ++this.#sequence.used
        break
      case "restart":
        if (phase && phase !== "restart-ready") return
        ++this.#epoch
        this.#rows = EMPTY_ROWS
        this.#cursor = null
        this.#loaded = false
        this.#sequence = null
        this.#error = null
        break
      case "loadMore":
        if (phase || this.#error || !this.#loaded || this.#cursor === null) return
        request = Object.freeze({ mode: "more", cursor: this.#cursor })
        break
      default:
        if (
          this.#error ||
          this.#loaded ||
          (phase && (phase !== "explicit-initial-load-ready" || action === "activate"))
        )
          return
    }
    if (action !== "retry") this.#setWait(null)
    else {
      this.#cancelWake?.()
      this.#cancelWake = null
    }
    const operation: Operation = {
      kind: "listing",
      action,
      request,
      epoch: this.#epoch,
      controller: new AbortController(),
    }
    this.#operation = operation
    this.#publish()
    previous?.controller.abort()
    if (this.#current(operation)) void this.#get(operation)
  }

  async #get(operation: Extract<Operation, { kind: "listing" }>): Promise<void> {
    let result: AuthenticatedStudentsResult
    try {
      result = await this.#deps.list({
        limit: STUDENTS_PAGE_SIZE,
        ...(operation.request.cursor === undefined ? {} : { cursor: operation.request.cursor }),
        signal: operation.controller.signal,
      })
    } catch {
      result = { kind: "failure", error: { kind: "network", status: null } }
    }
    if (!this.#current(operation)) return
    this.#syncAuth()
    if (!this.#current(operation)) return
    if (result.kind === "page") {
      let page: StudentsPage | null
      try {
        page = this.#deps.readPage(result)
      } catch {
        page = null
      }
      // The capability's point-of-use check can synchronously retire the runtime/controller.
      if (!this.#current(operation)) return
      if (!page) {
        this.#clear(this.#gate, "rejected-page")
        return
      }
      const rows =
        page.items.length === 0
          ? this.#rows
          : Object.freeze([
              ...this.#rows,
              ...page.items.map(({ studentId, fullName, group, createdAt }) =>
                Object.freeze({
                  rowKey: `row-${++this.#rowSequence}`,
                  studentId,
                  fullName,
                  group,
                  createdAt,
                }),
              ),
            ])
      if (!this.#current(operation)) return
      // No await, queued callback or React setter between publication validation and THIS commit.
      this.#rows = rows
      this.#cursor = page.nextCursor
      this.#loaded = true
      this.#sequence = null
      this.#error = null
      this.#setWait(null)
      this.#operation = null
      this.#publish()
    } else if (
      result.kind === "auth-required" ||
      result.kind === "auth-recovery-required" ||
      result.kind === "forbidden"
    ) {
      this.#clear(result.kind, result.kind === "auth-recovery-required" ? "renewable" : "retire")
    } else {
      this.#operation = null
      if (result.kind === "failure" && result.error.kind !== "aborted") {
        this.#acceptFailure(operation.request, result)
      } else this.#settleDiscard()
      // Cancelled/obsolete/aborted results settle quietly; never resurrect a retired operation.
      this.#publish()
    }
  }

  #recover(): void {
    if (!this.#active()) return
    this.#syncAuth()
    if (this.#gate !== "auth-recovery-required" || this.#operation || !this.#runtime) return
    const operation: Operation = {
      kind: "recovery",
      epoch: this.#epoch,
      controller: new AbortController(),
    }
    const runtime = this.#runtime
    this.#operation = operation
    this.#publish()
    if (this.#current(operation)) void this.#renew(operation, runtime)
  }

  async #renew(operation: Operation, runtime: ListingRuntime): Promise<void> {
    let result
    try {
      result = await runtime.actions.retryRefresh()
    } catch {
      result = null
    }
    if (!this.#current(operation)) return
    this.#syncAuth()
    if (!this.#current(operation)) return
    if (result?.kind === "completed" && this.#gate === "usable") {
      this.#operation = null
      this.#beginGet("renewed")
      this.#publish() // Renewal can succeed while the anonymous server floor still blocks listing.
    } else {
      const gate = this.#gate === "refreshing" ? "auth-recovery-required" : this.#gate
      this.#clear(gate, gate === "auth-recovery-required" ? "renewable" : "retire")
    }
  }
}

/** Pure factory. No browser/authentication/network work until explicit activate(). */
export function createStudentListingController(
  dependencies: Partial<ControllerDependencies> = {},
): StudentListingController {
  return Object.freeze(
    new ListingController({
      getRuntime: getBrowserAuthRuntime,
      list: listAuthenticatedStudents,
      readPage: readStudentsPageForPublication,
      monotonicNow: () => performance.now(),
      random: () => Math.random(),
      schedule: (callback, delay) => {
        const timer = setTimeout(callback, delay)
        return () => clearTimeout(timer)
      },
      ...dependencies,
    }),
  )
}
