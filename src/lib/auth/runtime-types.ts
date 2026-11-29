import type {
  AuthErrorCode,
  AuthFailure,
  CognitoAttempt,
  RequiredAttributeDescriptor,
  RequiredAttributeInput,
} from "@/lib/auth/types"

export type AuthRuntimeError = {
  readonly code:
    AuthErrorCode | "operation-timeout" | "challenge-expired" | "credential-unavailable"
  readonly message: string
  readonly recovery: AuthFailure["error"]["recovery"]
}

/** Only this sanitized union may enter React. Status is not proof of API authorization. */
export type AuthSnapshot =
  | { readonly status: "unauthenticated" }
  | { readonly status: "signing-in" }
  | {
      readonly status: "new-password-required"
      readonly requiredAttributes: readonly RequiredAttributeDescriptor[]
      readonly pending: boolean
      readonly error?: AuthRuntimeError
    }
  | { readonly status: "authenticated" | "refreshing"; readonly teacherHint: boolean }
  | {
      readonly status: "recoverable-failure"
      readonly error: AuthRuntimeError
      readonly teacherHint?: boolean
    }
  | {
      readonly status: "expired"
      readonly reason:
        "access-expired" | "operation-timeout" | "challenge-expired" | "session-ended"
      readonly recovery: "retry-refresh" | "fresh-sign-in"
      readonly error?: AuthRuntimeError
    }
  | { readonly status: "forbidden" }

export const UNAUTHENTICATED_SNAPSHOT: AuthSnapshot = Object.freeze({ status: "unauthenticated" })

export type AuthActionResult =
  | { readonly kind: "completed" }
  | { readonly kind: "obsolete" }
  | { readonly kind: "failure"; readonly error: AuthRuntimeError }

export interface AuthActions {
  /** Duplicate submissions are rejected. Replacement requires an explicit user action. */
  signIn(
    email: string,
    password: string,
    options?: { readonly replace?: boolean },
  ): Promise<AuthActionResult>
  completeNewPassword(
    password: string,
    attributes: readonly RequiredAttributeInput[],
  ): Promise<AuthActionResult>
  cancelChallenge(): void
  retryRefresh(): Promise<AuthActionResult>
  logout(): void
}

/** INTERNAL P5-06 identity. Runtime object identity, not its JSON, establishes membership. */
export interface CredentialIdentity {
  toJSON(): string
}

/** INTERNAL nonterminal data-retirement boundary, distinct from generation and token revision. */
export type ProtectedDataInvalidationEpoch = symbol

/**
 * INTERNAL, short-lived capability. Never return this through a UI action or React snapshot.
 * Reads fail closed inside the safety window: reacquire instead of retaining a token string.
 */
export interface AccessCredential {
  readonly identity: CredentialIdentity
  isCurrent(): boolean
  readAccessToken(): string | null
  toJSON(): string
}

export type CredentialResult =
  | { readonly kind: "credential"; readonly credential: AccessCredential }
  | Exclude<AuthActionResult, { readonly kind: "completed" }>

export interface AuthRuntime {
  readonly actions: AuthActions
  getSnapshot(): AuthSnapshot
  /** Pure internal read; never expose through React, UI actions or persistence. */
  getProtectedDataInvalidationEpoch(): ProtectedDataInvalidationEpoch
  subscribe(listener: () => void): () => void
  /** Synchronous boundary for P5-06 to clear records/cursors and abort supported requests. */
  subscribeInvalidation(listener: () => void): () => void
  readonly credentials: {
    acquire(): Promise<CredentialResult>
    renewRejected(identity: CredentialIdentity): Promise<CredentialResult>
    /** Identity currentness alone, not token validity or backend authorization. */
    isCurrent(identity: CredentialIdentity): boolean
    invalidateIfCurrent(identity: CredentialIdentity, state?: "expired" | "forbidden"): boolean
  }
  /** Document teardown/test cleanup only. Hook unmount must NOT call this. */
  destroy(): void
}

export interface AuthRuntimeDependencies {
  createAttempt(): CognitoAttempt
  /** Epoch milliseconds, used for the SDK clock-drift formula. */
  now(): number
  /** Monotonic milliseconds for bounded waiting despite wall-clock changes. */
  monotonicNow(): number
  schedule(callback: () => void, delayMs: number): () => void
}
