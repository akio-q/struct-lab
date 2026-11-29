import { Buffer } from "node:buffer"
import type { Page } from "@playwright/test"
import { expect } from "./fixtures"
import {
  classifyBrowserRequest,
  describePlaywrightRequest,
  PROTECTED_ADMIN_PATHNAME,
} from "./request-classifier"

export { PROTECTED_ADMIN_PATHNAME }

export interface AdminRow {
  readonly studentId: string
  readonly fullName: string
  readonly group: string
  readonly createdAt: string
}

/** Deterministic synthetic row; never a real student or credential. */
export function student(index: number, overrides: Partial<AdminRow> = {}): AdminRow {
  const suffix = String(index).padStart(4, "0")
  return {
    studentId: `00000000-0000-4000-8000-${suffix}`,
    fullName: `Synthetic Student ${index}`,
    group: `SYN-${String((index % 9) + 1).padStart(2, "0")}`,
    createdAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  }
}

export function studentsPage(rows: readonly AdminRow[], nextCursor: string | null) {
  return { items: rows, nextCursor }
}

/** Deliberately short-lived synthetic tokens for local-expiry coverage; never credentials. */
export function shortLivedSyntheticTokens(lifetimeSeconds: number) {
  const iat = Math.floor(Date.now() / 1000)
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const jwt = (payload: object) => `${encode({ alg: "none" })}.${encode(payload)}.synthetic`
  return {
    AccessToken: jwt({
      token_use: "access",
      iat,
      exp: iat + lifetimeSeconds,
      "cognito:groups": ["teachers"],
    }),
    IdToken: jwt({ token_use: "id", iat, exp: iat + lifetimeSeconds }),
    RefreshToken: "synthetic-refresh-credential",
    accessExpiresAt: iat + lifetimeSeconds,
  }
}

export interface ExpectedAdminReply {
  /** Exact decoded cursor; null means the parameter must be absent. */
  readonly cursor: string | null
  /**
   * Exact synthetic access token required as the bearer credential. Omitted
   * means only a synthetic access-token-shaped bearer is required. Compared
   * as a full bearer value; never retained in diagnostics or reports.
   */
  readonly accessToken?: string
  readonly status?: number
  readonly body?: unknown
  /**
   * Synthetic `Retry-After` wire value. Kept as an opaque fixture string so the
   * test can exercise numeric seconds, HTTP dates and out-of-range values.
   * Never asserted against or logged as UI text.
   */
  readonly retryAfter?: string
  /** Abort the browser request instead of fulfilling it (network failure). */
  readonly abort?: boolean
  /** Delay fulfilment; used to observe busy/cancel/logout states. */
  readonly hold?: Promise<void>
  readonly onRequest?: () => void
}

export interface RecordedAdminRequest {
  readonly method: string
  readonly cursor: string | null
  readonly limit: string | null
}

function isSyntheticAccessToken(authorization: string | undefined): boolean {
  if (!authorization?.startsWith("Bearer ")) return false
  const payload = authorization.slice("Bearer ".length).split(".")[1]
  if (!payload) return false
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      token_use?: unknown
    }
    return parsed.token_use === "access"
  } catch {
    return false
  }
}

/** Exact bearer comparison when expected; shape-only otherwise. Never logs the value. */
function authorizationMatches(authorization: string | undefined, expected?: string): boolean {
  return expected === undefined
    ? isSyntheticAccessToken(authorization)
    : authorization === `Bearer ${expected}`
}

/**
 * Classifier-aware protected API mock for `/admin/students`.
 *
 * Application document/RSC/prefetch traffic falls through unchanged; only
 * API-shaped requests are answered, and each must be GET with a synthetic
 * access-token bearer, `limit=20` and the exact expected opaque cursor.
 */
export async function mockAdminStudents(page: Page, applicationOrigin: string) {
  const expected: ExpectedAdminReply[] = []
  const requests: RecordedAdminRequest[] = []
  const tokenMatches: boolean[] = []
  const violations: string[] = []
  const unexpected: string[] = []

  await page.route(`**${PROTECTED_ADMIN_PATHNAME}*`, async (route) => {
    const request = route.request()
    const classification = classifyBrowserRequest(describePlaywrightRequest(request), {
      applicationOrigin,
    })

    if (classification.kind === "application") {
      await route.fallback()
      return
    }

    if (classification.kind !== "api" || classification.endpoint !== "protected") {
      unexpected.push(`${request.method()} ${classification.kind}`)
      await route.abort("blockedbyclient")
      return
    }

    const url = new URL(request.url())
    const cursor = url.searchParams.get("cursor")
    const limit = url.searchParams.get("limit")
    requests.push({ method: request.method(), cursor, limit })

    const fixture = expected.shift()
    if (!fixture) {
      unexpected.push("missing synthetic fixture")
      await route.abort("blockedbyclient")
      return
    }

    const requestViolations: string[] = []
    if (request.method() !== "GET") requestViolations.push("method")
    if (limit !== "20") requestViolations.push("limit")
    if (cursor !== fixture.cursor) requestViolations.push("cursor")
    const authorization = request.headers()["authorization"]
    const matched = authorizationMatches(authorization, fixture.accessToken)
    tokenMatches.push(matched)
    if (!matched)
      requestViolations.push(
        authorization === undefined || fixture.accessToken === undefined
          ? "authorization"
          : "authorization-exact",
      )

    fixture.onRequest?.()

    // A request-contract violation never silently fulfils: it is recorded and blocked.
    if (requestViolations.length > 0) {
      violations.push(...requestViolations)
      await route.abort("blockedbyclient")
      return
    }

    try {
      if (fixture.hold) await fixture.hold
      if (fixture.abort) {
        await route.abort("failed")
        return
      }
      await route.fulfill({
        status: fixture.status ?? 200,
        contentType: "application/json",
        ...(fixture.retryAfter === undefined
          ? {}
          : { headers: { "retry-after": fixture.retryAfter } }),
        body: JSON.stringify(fixture.body ?? { items: [], nextCursor: null }),
      })
    } catch {
      // A cancelled fetch can dispose the route before fulfilment.
    }
  })

  return {
    requests,
    /** One boolean per recorded request; never the token value itself. */
    tokenMatches,
    expect(reply: ExpectedAdminReply) {
      expected.push(reply)
    },
    /** Sanitized labels for negative tests that intentionally provoke a violation. */
    contractViolations() {
      return [...violations]
    },
    assertComplete() {
      expect(violations, "Protected admin request contract violations").toEqual([])
      expect(unexpected, "Unexpected admin traffic was blocked").toEqual([])
      expect(expected.length, "Every synthetic admin fixture must be consumed").toBe(0)
    },
  }
}

/** Sanitized classification labels for requests to the protected pathname. */
export function observeAdminTraffic(page: Page, applicationOrigin: string): string[] {
  const observed: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== applicationOrigin || url.pathname !== PROTECTED_ADMIN_PATHNAME) return
    const classification = classifyBrowserRequest(describePlaywrightRequest(request), {
      applicationOrigin,
    })
    const detail =
      classification.kind === "application"
        ? classification.envelope
        : classification.kind === "api"
          ? classification.endpoint
          : classification.reason
    observed.push(`${request.resourceType()}:${classification.kind}:${detail}`)
  })
  return observed
}
