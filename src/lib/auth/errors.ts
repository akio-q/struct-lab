import type { AuthErrorCode, AuthFailure } from "@/lib/auth/types"

const MESSAGES: Record<AuthErrorCode, string> = {
  "browser-required": "Sign-in is available only in the browser.",
  "configuration-unavailable": "Sign-in is not configured.",
  "authentication-failed": "Sign-in could not be completed.",
  "authentication-unavailable": "Sign-in is temporarily unavailable. Try signing in again.",
  "invalid-challenge": "The password challenge could not be completed.",
  "unsupported-challenge": "This sign-in step is not supported. Contact your administrator.",
  "invalid-session": "The session could not be established. Sign in again.",
  "refresh-rejected": "The session has ended. Sign in again.",
  "refresh-unavailable": "The session could not be renewed. Try again.",
  disposed: "This sign-in attempt is no longer active.",
  "operation-in-progress": "An authentication operation is already in progress.",
  "invalid-operation": "Start a new sign-in attempt.",
}

export function authFailure(
  code: AuthErrorCode,
  recovery: AuthFailure["error"]["recovery"] = "fresh-sign-in",
): AuthFailure {
  return Object.freeze({
    kind: "failure",
    error: Object.freeze({ code, message: MESSAGES[code], recovery }),
  })
}

/** Read only a service code, never retain raw errors/messages/causes. */
function serviceCode(error: unknown): unknown {
  try {
    if (typeof error !== "object" || error === null) return undefined
    if ("code" in error && typeof error.code === "string") return error.code
    if ("name" in error && typeof error.name === "string") return error.name
  } catch {
    /* Even unexpected error accessors must not escape a callback. */
  }
  return undefined
}

export function signInFailure(error: unknown): AuthFailure {
  const code = serviceCode(error)
  if (code === "PasswordResetRequiredException") return authFailure("unsupported-challenge")
  if (
    code === "NetworkError" ||
    code === "TooManyRequestsException" ||
    code === "LimitExceededException" ||
    code === "InternalErrorException" ||
    code === "ServiceUnavailableException"
  ) {
    return authFailure("authentication-unavailable")
  }
  // UserNotFoundException and NotAuthorizedException deliberately have identical outcomes.
  return authFailure("authentication-failed")
}

export function refreshFailure(error: unknown): AuthFailure {
  // refreshSession's REFRESH_TOKEN_AUTH rejection also clears SDK cache on this code.
  // Other errors (including missing codes, pool/config failures and transport ambiguity)
  // do not establish refresh-token invalidation.
  return serviceCode(error) === "NotAuthorizedException"
    ? authFailure("refresh-rejected")
    : authFailure("refresh-unavailable", "retry-refresh")
}
