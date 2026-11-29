import type { Request } from "@playwright/test"

/**
 * Test-only request classification for the Playwright network guard.
 *
 * `/admin/students` is both an application route and the protected backend
 * endpoint. The guard must let genuine Next.js document/RSC traffic through
 * while still requiring an explicit mock for API-shaped requests.
 *
 * These checks are coherence checks, not proof of the JavaScript caller. A
 * request that reproduces an entire valid Next.js envelope is indistinguishable
 * from that envelope through Playwright's public request metadata.
 */

export const PROTECTED_ADMIN_PATHNAME = "/admin/students"

export type ApplicationEnvelope = "page" | "document" | "rsc"

export type ApiEndpoint = "public" | "protected"

export type UnexpectedReason = "external-origin" | "ambiguous-path" | "unknown-admin-path"

export type RequestClassification =
  | { readonly kind: "application"; readonly envelope: ApplicationEnvelope }
  | { readonly kind: "api"; readonly endpoint: ApiEndpoint }
  | { readonly kind: "unexpected"; readonly reason: UnexpectedReason }

/** The browser-visible request facts the classifier is allowed to use. */
export interface BrowserRequestDescriptor {
  readonly url: string
  readonly method: string
  readonly hasPostData: boolean
  readonly isNavigationRequest: boolean
  readonly resourceType: string
  readonly headers: Readonly<Record<string, string>>
  /** Frame URL when Playwright can resolve it; null when frame metadata is unavailable. */
  readonly frameUrl?: string | null
}

export interface ClassificationOptions {
  /** Application origin, for example `http://localhost:3000`. */
  readonly applicationOrigin: string
}

const AUTHORIZATION = "authorization"
const CONTENT_TYPE = "content-type"
const ACCEPT = "accept"
const RSC = "rsc"
const STATE_TREE = "next-router-state-tree"
const PREFETCH = "next-router-prefetch"
const SEGMENT_PREFETCH = "next-router-segment-prefetch"
const NEXT_URL = "next-url"
const HMR_REFRESH = "next-hmr-refresh"
const ACTION = "next-action"
const SEC_FETCH_DEST = "sec-fetch-dest"
const SEC_FETCH_MODE = "sec-fetch-mode"

const PUBLIC_API_PATH = /^\/(?:students|health)(?:\/|$)/
const ADMIN_NAMESPACE_PATH = /^\/admin(?:\/|$)/i
// 12-byte SHA-256 digest encoded as base64url. The legacy short hash is not
// accepted because it only applies when crypto.subtle is unavailable, which is
// not the case for the Chromium-based guard.
const CACHE_BUSTER = /^[A-Za-z0-9_-]{16}$/

function normalizeHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const normalized: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string") normalized[name.toLowerCase()] = value
  }
  return normalized
}

function originOf(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function decodePathname(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return null
  }
}

function isRouterStateTree(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(value))
    return (
      Array.isArray(parsed) &&
      parsed.length >= 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "object" &&
      parsed[1] !== null &&
      !Array.isArray(parsed[1])
    )
  } catch {
    return false
  }
}

function isSegmentPath(value: string): boolean {
  return value.length > 0 && value.length <= 2048 && /^\/[^\s\u0000-\u001f]*$/.test(value)
}

function isNextUrl(value: string): boolean {
  if (value.length === 0 || value.length > 8192 || /[\s\u0000-\u001f]/.test(value)) return false
  return value.startsWith("/") || /^https?:\/\//i.test(value)
}

function isSameApplicationOrigin(value: string | null | undefined, applicationOrigin: string) {
  return value === null || value === undefined || originOf(value) === applicationOrigin
}

function isDocumentEnvelope(
  request: BrowserRequestDescriptor,
  headers: Record<string, string>,
  url: URL,
  applicationOrigin: string,
): boolean {
  if (request.method !== "GET") return false
  if (request.hasPostData) return false
  if (!request.isNavigationRequest) return false
  if (request.resourceType !== "document") return false
  if (headers[AUTHORIZATION] !== undefined) return false
  if (headers[CONTENT_TYPE] !== undefined) return false
  if (headers[ACTION] !== undefined) return false
  if (headers[RSC] !== undefined) return false
  if (headers[STATE_TREE] !== undefined) return false
  if (headers[PREFETCH] !== undefined) return false
  if (headers[SEGMENT_PREFETCH] !== undefined) return false
  if (headers[NEXT_URL] !== undefined) return false
  if (headers[HMR_REFRESH] !== undefined) return false
  if (url.search !== "") return false

  const accept = headers[ACCEPT]
  if (accept === undefined || !/text\/html/i.test(accept)) return false
  if (/application\/json/i.test(accept) || /text\/x-component/i.test(accept)) return false

  if (headers[SEC_FETCH_DEST] !== undefined && headers[SEC_FETCH_DEST] !== "document") return false
  if (headers[SEC_FETCH_MODE] !== undefined && headers[SEC_FETCH_MODE] !== "navigate") return false

  // Initial document navigation can precede frame creation. A known frame must
  // belong to this application (or still be the initial about:blank document).
  if (request.frameUrl && request.frameUrl !== "about:blank") {
    if (!isSameApplicationOrigin(request.frameUrl, applicationOrigin)) return false
  }
  return true
}

function isRscEnvelope(
  request: BrowserRequestDescriptor,
  headers: Record<string, string>,
  url: URL,
  applicationOrigin: string,
): boolean {
  if (request.method !== "GET") return false
  if (request.hasPostData) return false
  if (request.isNavigationRequest) return false
  if (request.resourceType !== "fetch") return false
  // An RSC fetch must come from an application frame; fail closed if unknown.
  if (!request.frameUrl || request.frameUrl === "about:blank") return false
  if (!isSameApplicationOrigin(request.frameUrl, applicationOrigin)) return false
  if (headers[AUTHORIZATION] !== undefined) return false
  if (headers[CONTENT_TYPE] !== undefined) return false
  if (headers[ACTION] !== undefined) return false
  if (headers[RSC] !== "1") return false

  const accept = headers[ACCEPT]
  if (accept !== undefined && /application\/json/i.test(accept)) return false
  if (headers[SEC_FETCH_DEST] !== undefined && headers[SEC_FETCH_DEST] !== "empty") return false

  // The application route owns no query parameters yet. `_rsc` is framework
  // metadata; anything else is API intent (for example limit/cursor).
  for (const key of url.searchParams.keys()) {
    if (key !== "_rsc") return false
  }
  if (url.searchParams.getAll("_rsc").length > 1) return false

  const stateTree = headers[STATE_TREE]
  const prefetch = headers[PREFETCH]
  const segment = headers[SEGMENT_PREFETCH]
  const nextUrl = headers[NEXT_URL]
  const hmrRefresh = headers[HMR_REFRESH]

  if (prefetch !== undefined && !["0", "1", "2", "3"].includes(prefetch)) return false
  if (hmrRefresh !== undefined && hmrRefresh !== "1") return false
  if (hmrRefresh !== undefined && stateTree === undefined) return false
  if (stateTree !== undefined && !isRouterStateTree(stateTree)) return false
  if (segment !== undefined && !isSegmentPath(segment)) return false
  if (nextUrl !== undefined && !isNextUrl(nextUrl)) return false

  // Supported installed-Next shapes:
  //   navigation: rsc + router-state tree
  //   full prefetch: rsc + router-state tree + prefetch 1
  //   partial prefetch: rsc + router-state tree + prefetch 2/3
  //   tree/segment prefetch: rsc + prefetch 1 + segment path (no state tree)
  // A legacy `prefetch: 0` is treated like an absent prefetch header.
  const effectivePrefetch = prefetch === "0" ? undefined : prefetch
  if (segment !== undefined) {
    if (effectivePrefetch !== "1") return false
  } else if (stateTree !== undefined && effectivePrefetch === undefined) {
    // RSC navigation.
  } else if (stateTree !== undefined && effectivePrefetch === "1") {
    // Full prefetch.
  } else if (stateTree !== undefined && (effectivePrefetch === "2" || effectivePrefetch === "3")) {
    // Partial prefetch.
  } else {
    return false
  }

  const hasPrefetch = effectivePrefetch !== undefined
  const expectsCacheBuster =
    hasPrefetch || segment !== undefined || stateTree !== undefined || nextUrl !== undefined
  const cacheBusterCount = url.searchParams.getAll("_rsc").length

  if (expectsCacheBuster) {
    if (cacheBusterCount !== 1) return false
    const cacheBuster = url.searchParams.get("_rsc")
    if (cacheBuster === null || !CACHE_BUSTER.test(cacheBuster)) return false
  } else if (cacheBusterCount !== 0) {
    return false
  }

  return true
}

export function classifyBrowserRequest(
  request: BrowserRequestDescriptor,
  options: ClassificationOptions,
): RequestClassification {
  const applicationOrigin = originOf(options.applicationOrigin)
  if (applicationOrigin === null) return { kind: "unexpected", reason: "external-origin" }

  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return { kind: "unexpected", reason: "ambiguous-path" }
  }

  if (url.origin !== applicationOrigin) return { kind: "unexpected", reason: "external-origin" }

  const headers = normalizeHeaders(request.headers)
  const decodedPathname = decodePathname(url.pathname)
  if (decodedPathname === null) return { kind: "unexpected", reason: "ambiguous-path" }

  if (decodedPathname === PROTECTED_ADMIN_PATHNAME) {
    // Both the literal and decoded pathname must be exactly the protected
    // route. Encoded or normalized variants that merely decode to it are not
    // treated as the application route.
    if (url.pathname !== PROTECTED_ADMIN_PATHNAME) {
      return { kind: "unexpected", reason: "ambiguous-path" }
    }

    if (isDocumentEnvelope(request, headers, url, applicationOrigin)) {
      return { kind: "application", envelope: "document" }
    }
    if (isRscEnvelope(request, headers, url, applicationOrigin)) {
      return { kind: "application", envelope: "rsc" }
    }
    return { kind: "api", endpoint: "protected" }
  }

  if (ADMIN_NAMESPACE_PATH.test(decodedPathname)) {
    return {
      kind: "unexpected",
      reason: decodedPathname !== url.pathname ? "ambiguous-path" : "unknown-admin-path",
    }
  }

  if (PUBLIC_API_PATH.test(decodedPathname)) {
    return { kind: "api", endpoint: "public" }
  }

  // Every other same-origin path keeps the pre-existing fallback behavior.
  return { kind: "application", envelope: "page" }
}

/** Extracts only the facts the classifier needs; never retains header values. */
export function describePlaywrightRequest(request: Request): BrowserRequestDescriptor {
  let hasPostData = true
  try {
    hasPostData = request.postData() !== null
  } catch {
    hasPostData = true
  }

  let headers: Record<string, string> = {}
  try {
    headers = request.headers()
  } catch {
    headers = {}
  }

  let frameUrl: string | null = null
  try {
    frameUrl = request.frame().url()
  } catch {
    frameUrl = null
  }

  return {
    url: request.url(),
    method: request.method(),
    hasPostData,
    isNavigationRequest: request.isNavigationRequest(),
    resourceType: request.resourceType(),
    headers,
    frameUrl,
  }
}
