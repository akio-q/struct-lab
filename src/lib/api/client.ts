import { getApiConfig } from "@/lib/config"
import {
  type ApiError,
  abortedError,
  httpError,
  invalidResponseError,
  networkError,
  timeoutError,
} from "@/lib/api/errors"

export const DEFAULT_TIMEOUT_MS = 10_000

export interface ApiRequestOptions {
  /** Exact success status documented for the endpoint. */
  readonly expectedStatus: number
  readonly method?: "GET" | "POST"
  readonly query?: URLSearchParams
  readonly body?: unknown
  /** Sends `Authorization: Bearer <token>`; omit it for public endpoints. */
  readonly accessToken?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

/**
 * Sends one request to the StructLab API.
 *
 * The client never retries. The timeout covers both the fetch call and reading
 * the response body, and the timer plus caller abort listener are always
 * cleaned up. Failures are normalized into `ApiError` without exposing raw
 * gateway bodies, headers or tokens.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions): Promise<T> {
  const { baseUrl } = getApiConfig()
  const method = options.method ?? "GET"
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const callerSignal = options.signal
  const controller = new AbortController()

  if (callerSignal?.aborted) {
    throw abortedError()
  }

  let timedOut = false
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const handleCallerAbort = () => controller.abort()
  callerSignal?.addEventListener("abort", handleCallerAbort, { once: true })

  try {
    const url = buildApiUrl(baseUrl, path, options.query)

    let response: Response

    try {
      response = await fetch(url, {
        method,
        headers: buildHeaders(options),
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        cache: "no-store",
        signal: controller.signal,
      })
    } catch (error) {
      throw toTransportError(error, timedOut, callerSignal?.aborted === true)
    }

    if (response.status !== options.expectedStatus) {
      const errorText = await readTextSafely(response)
      throw httpError(response.status, readServerMessage(errorText))
    }

    let text: string

    try {
      text = await response.text()
    } catch (error) {
      throw toTransportError(error, timedOut, callerSignal?.aborted === true)
    }

    return parseResponseBody<T>(text)
  } finally {
    clearTimeout(timeoutId)
    callerSignal?.removeEventListener("abort", handleCallerAbort)
  }
}

function buildApiUrl(baseUrl: string, path: string, query?: URLSearchParams): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const search = query?.toString() ?? ""

  return search === "" ? `${baseUrl}${normalizedPath}` : `${baseUrl}${normalizedPath}?${search}`
}

function buildHeaders(options: ApiRequestOptions): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
  }

  if (options.accessToken !== undefined) {
    headers.Authorization = `Bearer ${options.accessToken}`
  }

  return headers
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  )
}

function toTransportError(error: unknown, timedOut: boolean, callerAborted: boolean): ApiError {
  if (timedOut) {
    return timeoutError()
  }

  if (callerAborted || isAbortError(error)) {
    return abortedError()
  }

  return networkError()
}

/** Used on the error path so a broken body never hides a known HTTP status. */
async function readTextSafely(response: Response): Promise<string> {
  try {
    return await response.text()
  } catch {
    return ""
  }
}

function readServerMessage(text: string): string | null {
  if (text.trim() === "") {
    return null
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }

  const message = (parsed as { error?: unknown }).error

  return typeof message === "string" ? message : null
}

function parseResponseBody<T>(text: string): T {
  if (text.trim() === "") {
    throw invalidResponseError("The service returned an empty response.")
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(text)
  } catch {
    throw invalidResponseError("The service returned a response that is not valid JSON.")
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw invalidResponseError("The service returned a response that is not a JSON object.")
  }

  return parsed as T
}
