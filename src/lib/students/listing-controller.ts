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
}
type Gate =
  | "usable"
  | "refreshing"
  | "unauthenticated"
  | "forbidden"
  | "auth-required"
  | "auth-recovery-required"
type PageRequest = { readonly mode: "initial" | "more"; readonly cursor?: string }
type Operation = {
  readonly epoch: number
  readonly controller: AbortController
} & ({ readonly kind: "listing"; readonly request: PageRequest } | { readonly kind: "recovery" })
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
  #retryPage: PageRequest | null = null
  #snapshot = IDLE
  #listeners = new Set<() => void>()
  #offInvalidation: (() => void) | null = null
  #offAuth: (() => void) | null = null
  readonly actions: StudentListingActions

  constructor(dependencies: ControllerDependencies) {
    this.#deps = dependencies
    this.actions = Object.freeze({
      loadInitial: () => {
        if (this.#canRequest() && !this.#operation && !this.#loaded && !this.#error)
          this.#beginGet(FIRST_PAGE)
      },
      loadMore: () => {
        if (
          this.#canRequest() &&
          !this.#operation &&
          this.#loaded &&
          this.#cursor !== null &&
          !this.#error
        )
          this.#beginGet(Object.freeze({ mode: "more", cursor: this.#cursor }))
      },
      retry: () => {
        if (this.#canRequest() && !this.#operation && this.#error && this.#retryPage)
          this.#beginGet(this.#retryPage)
      },
      restart: () => {
        if (!this.#canRequest() || this.#operation?.kind === "recovery") return
        const epoch = this.#clear(this.#gate)
        if (this.#epoch === epoch && !this.#operation && this.#canRequest())
          this.#beginGet(FIRST_PAGE)
      },
      retryRenewal: () => this.#recover(),
      cancel: () => {
        if (!this.#active() || !this.#operation) return
        const operation = this.#operation
        ++this.#epoch
        this.#operation = null
        this.#error = null
        this.#retryPage = null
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
      if (this.#activation === activation && this.#epoch === epoch) this.actions.loadInitial()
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
      this.#clear(gateFor(snapshot))
      return
    }
    if (snapshot === this.#lastAuth) return
    this.#lastAuth = snapshot
    const gate = gateFor(snapshot)
    if (gate !== "usable" && gate !== "refreshing") this.#clear(gate)
    else {
      this.#gate = gate
      this.#publish()
    }
  }

  #canRequest(): boolean {
    if (!this.#active()) return false
    this.#syncAuth()
    return this.#active() && this.#gate === "usable"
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
  #clear(gate: Gate): number {
    const epoch = ++this.#epoch
    const operation = this.#operation
    this.#operation = null
    this.#gate = gate
    this.#rows = EMPTY_ROWS
    this.#cursor = null
    this.#loaded = false
    this.#error = null
    this.#retryPage = null
    this.#publish()
    operation?.controller.abort()
    return epoch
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
    if (this.#error)
      return { ...data, status: "error", error: this.#error, retryable: this.#retryPage !== null }
    if (!this.#loaded) return IDLE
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

  #beginGet(request: PageRequest): void {
    const operation: Operation = {
      kind: "listing",
      request,
      epoch: this.#epoch,
      controller: new AbortController(),
    }
    this.#operation = operation
    this.#error = null
    this.#retryPage = null
    this.#publish()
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
        if (this.#current(operation)) this.#clear(this.#gate)
        return
      }
      // The capability's point-of-use check can synchronously retire the runtime/controller.
      if (!this.#current(operation)) return
      if (!page) {
        this.#clear(this.#gate)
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
      this.#operation = null
      this.#publish()
    } else if (
      result.kind === "auth-required" ||
      result.kind === "auth-recovery-required" ||
      result.kind === "forbidden"
    ) {
      this.#clear(result.kind)
    } else {
      this.#operation = null
      if (result.kind === "failure" && result.error.kind !== "aborted") {
        this.#error = Object.freeze({ kind: result.error.kind, status: result.error.status })
        this.#retryPage = retryable(this.#error) ? operation.request : null
      }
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
      this.#beginGet(FIRST_PAGE)
    } else this.#clear(this.#gate === "refreshing" ? "auth-recovery-required" : this.#gate)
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
      ...dependencies,
    }),
  )
}
