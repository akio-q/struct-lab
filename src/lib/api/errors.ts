/**
 * Normalized API failures.
 *
 * Every error keeps only safe, structured data: a kind, an HTTP status when one
 * exists, and a server message that has been checked against the messages the
 * StructLab backend is documented to return. Raw response bodies, request
 * headers, access tokens and transport error causes are never retained.
 */

export type ApiErrorKind =
  "configuration" | "validation" | "http" | "timeout" | "aborted" | "network" | "invalid-response"

export type HttpMethod = "GET" | "POST"
export type RetryAfterMs = number | "beyond-range"

export function isTransientHttpStatus(status: number | null): boolean {
  return status === 429 || (status !== null && status >= 500 && status <= 599)
}

export interface ApiErrorOptions {
  readonly status?: number | null
  readonly serverMessage?: string | null
  readonly retryAfterMs?: RetryAfterMs
}

/** Recognized backend messages documented in the API contract. */
const KNOWN_SERVER_MESSAGES: ReadonlySet<string> = new Set([
  "Content-Type must be application/json",
  "Request body must be at most 4096 bytes",
  "Request body is required",
  "Request body must be valid JSON",
  "Request body must be a JSON object",
  "fullName must be a non-empty string",
  "fullName must be at most 200 characters",
  "fullName contains unsupported characters",
  "fullName must contain visible characters",
  "group must be a non-empty string",
  "group must be at most 50 characters",
  "group contains unsupported characters",
  "group must contain visible characters",
  "limit must be an integer between 1 and 100",
  "cursor must not be empty",
  "cursor is invalid",
  "Unauthorized",
  "Forbidden",
  "Internal server error",
])

/** Fixed, user-facing copy keyed by HTTP status. */
const SAFE_STATUS_MESSAGES: Readonly<Record<number, string | undefined>> = {
  400: "The request was rejected.",
  401: "Your session is invalid or has expired.",
  403: "You do not have access to this resource.",
  404: "The requested resource was not found.",
  413: "The request body is too large.",
  415: "The request format is not supported.",
  429: "Too many requests. Try again later.",
}

function normalizeServerMessage(value: string | null): string | null {
  if (value === null) {
    return null
  }

  const trimmed = value.trim()

  return KNOWN_SERVER_MESSAGES.has(trimmed) ? trimmed : null
}

function statusMessage(status: number): string {
  const known = SAFE_STATUS_MESSAGES[status]

  if (known !== undefined) {
    return known
  }

  if (status >= 500 && status <= 599) {
    return "The service is temporarily unavailable."
  }

  return `The request failed with status ${status}.`
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number | null
  readonly serverMessage: string | null
  declare readonly retryAfterMs?: RetryAfterMs

  constructor(kind: ApiErrorKind, message: string, options: ApiErrorOptions = {}) {
    super(message)
    this.name = "ApiError"
    this.kind = kind
    this.status = options.status ?? null
    this.serverMessage = normalizeServerMessage(options.serverMessage ?? null)
    const delay = options.retryAfterMs
    if (
      kind === "http" &&
      isTransientHttpStatus(this.status) &&
      (delay === "beyond-range" ||
        (typeof delay === "number" && Number.isSafeInteger(delay) && delay >= 0))
    )
      this.retryAfterMs = delay
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError
}

/**
 * Creates an HTTP error with fixed copy. `serverMessage` is untrusted input and
 * is only kept when it matches a documented backend message.
 */
export function httpError(
  status: number,
  serverMessage?: string | null,
  retryAfterMs?: RetryAfterMs,
): ApiError {
  return new ApiError("http", statusMessage(status), {
    status,
    serverMessage: serverMessage ?? null,
    retryAfterMs,
  })
}

export function timeoutError(): ApiError {
  return new ApiError("timeout", "The request timed out. The result may be unknown.")
}

export function abortedError(): ApiError {
  return new ApiError("aborted", "The request was cancelled.")
}

export function networkError(): ApiError {
  return new ApiError("network", "Could not reach the service. Check your connection.")
}

export function invalidResponseError(
  detail = "The service returned an unexpected response.",
): ApiError {
  return new ApiError("invalid-response", detail)
}

export function validationError(message: string): ApiError {
  return new ApiError("validation", message)
}

/**
 * Method-aware retry policy for callers. Nothing in the client retries on its
 * own. `POST` is never reported as safe to retry because the backend has no
 * idempotency key, while a future GET policy may retry transient failures.
 */
export function isRetryableFailure(error: unknown, method: HttpMethod): boolean {
  if (method !== "GET" || !(error instanceof ApiError)) {
    return false
  }

  switch (error.kind) {
    case "network":
    case "timeout":
      return true
    case "http":
      return isTransientHttpStatus(error.status)
    default:
      return false
  }
}
