import { getApiConfig } from "@/lib/config"
import {
  type ApiError,
  type RetryAfterMs,
  abortedError,
  httpError,
  invalidResponseError,
  isTransientHttpStatus,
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
      const retryAfterMs =
        method === "GET" &&
        path === "/admin/students" &&
        options.accessToken !== undefined &&
        isTransientHttpStatus(response.status)
          ? readRetryAfter(response, Date.now())
          : undefined
      const errorText = await readTextSafely(response)
      throw httpError(response.status, readServerMessage(errorText), retryAfterMs)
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

const MAX_DELAY_SECONDS = String(Math.floor(Number.MAX_SAFE_INTEGER / 1000))
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ")

/** Parse the three HTTP-date wire grammars in UTC; never let Date silently roll an invalid day. */
function httpDateMs(value: string, receivedAt: number): number | undefined {
  const imf = /^([A-Z][a-z]{2}), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}:\d{2}:\d{2}) GMT$/.exec(
    value,
  )
  const rfc850 = /^([A-Z][a-z]+), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/.exec(
    value,
  )
  const asctime = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/.exec(
    value,
  )
  const parts =
    imf ??
    rfc850 ??
    (asctime && [asctime[0], asctime[1], asctime[3], asctime[2], asctime[5], asctime[4]])
  if (!parts) return undefined
  const [, weekday, dayText, monthText, yearText, time] = parts
  const month = MONTHS.indexOf(monthText)
  const day = Number(dayText)
  const [hour, minute, second] = time.split(":").map(Number)
  if (month < 0 || hour > 23 || minute > 59 || second > 60) return undefined

  let year = Number(yearText)
  const date = new Date(0)
  date.setUTCHours(hour, minute, Math.min(second, 59))
  if (rfc850) {
    // Select the most recent matching year no more than 50 years in the future.
    const cutoff = new Date(receivedAt)
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() + 50)
    year += Math.floor(cutoff.getUTCFullYear() / 100) * 100
    date.setUTCFullYear(year, month, day)
    if (date.getTime() + (second === 60 ? 1000 : 0) > cutoff.getTime()) year -= 100
  }
  date.setUTCFullYear(year, month, day)
  const expectedWeekday = DAYS[date.getUTCDay()]
  if (
    date.getUTCDate() !== day ||
    weekday !== (rfc850 ? expectedWeekday : expectedWeekday.slice(0, 3))
  )
    return undefined
  if (second === 60) {
    // HTTP permits a UTC leap second at month end; JS represents it at the next boundary.
    if (hour !== 23 || minute !== 59 || new Date(date.getTime() + 1000).getUTCDate() !== 1)
      return undefined
    return date.getTime() + 1000
  }
  return date.getTime()
}

function readRetryAfter(response: Response, receivedAt: number): RetryAfterMs | undefined {
  let value: string | null
  try {
    value = response.headers.get("Retry-After")
  } catch {
    return undefined // An unreadable header must not hide a known HTTP status.
  }
  if (!value) return undefined
  if (/^\d+$/.test(value)) {
    const seconds = value.replace(/^0+/, "")
    if (
      seconds.length > MAX_DELAY_SECONDS.length ||
      (seconds.length === MAX_DELAY_SECONDS.length && seconds > MAX_DELAY_SECONDS)
    )
      return "beyond-range"
    return Number(seconds) * 1000
  }
  const date = httpDateMs(value, receivedAt)
  if (date === undefined) return undefined
  const delay = Math.max(0, date - receivedAt)
  return Number.isSafeInteger(delay) ? delay : "beyond-range"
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
