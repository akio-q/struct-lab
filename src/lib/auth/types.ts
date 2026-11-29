/** Internal authentication contracts. Never use session handles as React state or server props. */
export type RequiredAttributeName = "email" | "name" | "given_name" | "family_name" | "phone_number"

/** The only challenge information suitable for eventual UI state; no existing values or session IDs. */
export interface RequiredAttributeDescriptor {
  readonly name: RequiredAttributeName
  readonly label: string
  readonly inputType: "text" | "email" | "tel"
}

export interface RequiredAttributeInput {
  readonly name: RequiredAttributeName
  readonly value: string
}

export interface SessionMetadata {
  readonly accessExpiresAt: number
  /** SDK convention: local epoch seconds minus token issuance seconds. */
  readonly clockDrift: number
  /** Unverified, exact case-sensitive group hint. The backend alone authorizes. */
  readonly teacherHint: boolean
}

/**
 * Opaque, revocable handle for the future PRIVATE runtime only. Not a public DTO.
 * JSON serialization is redacted; disposal/renewal invalidates old handles.
 * Remaining access validity in seconds = accessExpiresAt - (Date.now()/1000 - clockDrift).
 * The runtime, not this adapter, applies the 60-second window and generation/revision policy.
 */
export interface PrivateAuthSession {
  readonly metadata: SessionMetadata | null
  readAccessToken(): string | null
  toJSON(): string
}

export type AuthErrorCode =
  | "browser-required"
  | "configuration-unavailable"
  | "authentication-failed"
  | "authentication-unavailable"
  | "invalid-challenge"
  | "unsupported-challenge"
  | "invalid-session"
  | "refresh-rejected"
  | "refresh-unavailable"
  | "disposed"
  | "operation-in-progress"
  | "invalid-operation"

export interface AuthFailure {
  readonly kind: "failure"
  readonly error: {
    readonly code: AuthErrorCode
    readonly message: string
    readonly recovery: "fresh-sign-in" | "retry-challenge" | "retry-refresh" | "wait" | "none"
  }
}

export type AuthOutcome =
  | { readonly kind: "authenticated"; readonly session: PrivateAuthSession }
  | {
      readonly kind: "new-password-required"
      readonly requiredAttributes: readonly RequiredAttributeDescriptor[]
    }
  | AuthFailure

/** One attempt, one user, one disposable cache; no implicit restoration or retry orchestration. */
export interface CognitoAttempt {
  signIn(email: string, password: string): Promise<AuthOutcome>
  completeNewPassword(
    password: string,
    attributes: readonly RequiredAttributeInput[],
  ): Promise<AuthOutcome>
  refresh(): Promise<AuthOutcome>
  /**
   * Synchronous local retirement, not network cancellation/revocation.
   * On ANY runtime deadline, dispose this entire attempt before proceeding: never reuse its
   * user/cache. Late SDK writes precede callbacks. Start a fresh sign-in if credentials are lost.
   * P5-05.3 still owns deadlines, session generations, token revisions and single-flight refresh.
   */
  dispose(): void
}
