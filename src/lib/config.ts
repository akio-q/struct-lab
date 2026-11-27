import { ApiError } from "@/lib/api/errors"

/**
 * Public configuration for the StructLab API integration.
 *
 * Each variable is referenced literally as `process.env.NEXT_PUBLIC_...` inside
 * a function. Next.js inlines those references at build time, so destructuring
 * `process.env` or indexing it dynamically would leave the browser bundle with
 * `undefined`.
 *
 * Nothing here runs at import time: the playground must keep building and
 * working when no integration configuration is present. Getters validate on
 * first use and never fall back to a built-in endpoint.
 */

const API_BASE_URL_VAR = "NEXT_PUBLIC_API_BASE_URL"
const COGNITO_REGION_VAR = "NEXT_PUBLIC_COGNITO_REGION"
const COGNITO_USER_POOL_ID_VAR = "NEXT_PUBLIC_COGNITO_USER_POOL_ID"
const COGNITO_CLIENT_ID_VAR = "NEXT_PUBLIC_COGNITO_CLIENT_ID"

const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

export class ConfigurationError extends ApiError {
  constructor(message: string) {
    super("configuration", message)
    this.name = "ConfigurationError"
  }
}

export interface ApiConfig {
  readonly baseUrl: string
}

export interface CognitoConfig {
  readonly region: string
  readonly userPoolId: string
  readonly clientId: string
}

function readRequired(value: string | undefined, name: string): string {
  const trimmed = (value ?? "").trim()

  if (trimmed === "") {
    throw new ConfigurationError(`${name} is not configured.`)
  }

  return trimmed
}

/**
 * Normalizes and validates the public API base URL.
 *
 * The result is an origin only: no credentials, query, fragment, path or
 * trailing slash. Plain HTTP is allowed only for local development hosts.
 */
export function normalizeApiBaseUrl(value: string): string {
  const trimmed = readRequired(value, API_BASE_URL_VAR)
  const withoutTrailingSlashes = trimmed.replace(/\/+$/, "")

  let url: URL

  try {
    url = new URL(withoutTrailingSlashes)
  } catch {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must be an absolute URL.`)
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must use the http or https protocol.`)
  }

  if (url.username !== "" || url.password !== "") {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must not include credentials.`)
  }

  if (url.search !== "") {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must not include query parameters.`)
  }

  if (url.hash !== "") {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must not include a URL fragment.`)
  }

  if (url.pathname !== "/") {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must not include a path.`)
  }

  if (url.protocol === "http:" && !LOCAL_HOSTNAMES.has(url.hostname)) {
    throw new ConfigurationError(`${API_BASE_URL_VAR} must use https outside local development.`)
  }

  return url.origin
}

export function getApiConfig(): ApiConfig {
  return { baseUrl: normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL ?? "") }
}

/** True only when the API base URL is present and passes validation. */
export function isApiConfigured(): boolean {
  try {
    normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL ?? "")
    return true
  } catch {
    return false
  }
}

export function getCognitoConfig(): CognitoConfig {
  return {
    region: readRequired(process.env.NEXT_PUBLIC_COGNITO_REGION, COGNITO_REGION_VAR),
    userPoolId: readRequired(
      process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID,
      COGNITO_USER_POOL_ID_VAR,
    ),
    clientId: readRequired(process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID, COGNITO_CLIENT_ID_VAR),
  }
}

/** Reserved for the future sign-in flow; public API calls do not need it. */
export function isCognitoConfigured(): boolean {
  const region = process.env.NEXT_PUBLIC_COGNITO_REGION
  const userPoolId = process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID
  const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID

  return [region, userPoolId, clientId].every(
    (value) => typeof value === "string" && value.trim() !== "",
  )
}
