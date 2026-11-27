import http from "node:http"
import https from "node:https"
import { Buffer } from "node:buffer"
import { expect, vi } from "vitest"

export const SYNTHETIC_EMAIL = "teacher@example.test"
export const SYNTHETIC_PASSWORD = " Synthetic-Only1! "
export const CANONICAL_USERNAME = "synthetic-canonical-user"

export function configureTestCognito(): void {
  vi.stubEnv("NEXT_PUBLIC_COGNITO_REGION", "eu-north-1")
  vi.stubEnv("NEXT_PUBLIC_COGNITO_USER_POOL_ID", "eu-north-1_TEST123")
  vi.stubEnv("NEXT_PUBLIC_COGNITO_CLIENT_ID", "syntheticClient123")
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((finish) => {
    resolve = finish
  })
  return { promise, resolve }
}

export function syntheticTokens(
  options: { groups?: unknown; drift?: number; omitRefresh?: boolean } = {},
) {
  const iat = Math.floor(Date.now() / 1000) - (options.drift ?? 0)
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  // Deliberately unsigned fixtures, NOT credentials; no application SRP/verification crypto.
  const jwt = (payload: object) => `${encode({ alg: "none" })}.${encode(payload)}.synthetic`
  return {
    AccessToken: jwt({
      token_use: "access",
      iat,
      exp: iat + 900,
      "cognito:groups": options.groups ?? ["teachers"],
    }),
    IdToken: jwt({ token_use: "id", iat, exp: iat + 3600 }),
    ...(!options.omitRefresh ? { RefreshToken: "synthetic-refresh-credential" } : {}),
    accessExpiresAt: iat + 900,
  }
}

export function srpChallenge() {
  return {
    ChallengeName: "PASSWORD_VERIFIER",
    Session: "synthetic-srp-session",
    ChallengeParameters: {
      USER_ID_FOR_SRP: CANONICAL_USERNAME,
      SRP_B: "2",
      SALT: "1",
      SECRET_BLOCK: Buffer.from("synthetic-secret-block").toString("base64"),
    },
  }
}

export function passwordChallenge(
  required: readonly string[] = ["name"],
  existing: object = { email: SYNTHETIC_EMAIL },
) {
  return {
    ChallengeName: "NEW_PASSWORD_REQUIRED",
    Session: "synthetic-password-session",
    ChallengeParameters: {
      requiredAttributes: JSON.stringify(required.map((name) => `userAttributes.${name}`)),
      userAttributes: JSON.stringify(existing),
    },
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

export function serviceError(code: string): Response {
  return jsonResponse(
    { __type: code, message: "Synthetic sensitive detail that must not escape" },
    400,
  )
}

export interface TestRequest {
  readonly operation: string
  readonly action: string
  readonly body: {
    AuthFlow?: string
    ChallengeName?: string
    AuthParameters?: Record<string, unknown>
    ChallengeResponses?: Record<string, unknown>
    Session?: string
    [key: string]: unknown
  }
}

/** Every request must match the next explicit fixture; never delegates to a real transport. */
export function mockCognitoTransport() {
  const queue: { action: string; reply: () => Response | Promise<Response> }[] = []
  const requests: TestRequest[] = []
  const unexpected: string[] = []
  const fetch = vi.fn(async (url: unknown, options?: RequestInit) => {
    const operation =
      new Headers(options?.headers).get("X-Amz-Target")?.split(".").pop() ?? "unknown"
    const body =
      typeof options?.body === "string" ? (JSON.parse(options.body) as TestRequest["body"]) : {}
    const action = `${operation}:${body.AuthFlow ?? body.ChallengeName ?? ""}`
    const fixture = queue.shift()
    if (
      url !== "https://cognito-idp.eu-north-1.amazonaws.com/" ||
      options?.method !== "POST" ||
      fixture?.action !== action
    ) {
      unexpected.push(action)
      throw new Error("Unmatched authentication request blocked")
    }
    requests.push({ operation, action, body })
    return fixture.reply()
  })
  vi.stubGlobal("fetch", fetch)
  return {
    requests,
    enqueue(action: string, reply: Response | (() => Response | Promise<Response>)) {
      queue.push({ action, reply: typeof reply === "function" ? reply : () => reply })
    },
    assertComplete() {
      expect(unexpected, "Unmatched authentication transport was blocked").toEqual([])
      expect(queue.length, "Every expected transport fixture must be consumed").toBe(0)
    },
  }
}

/** Install BEFORE SDK loading. Also block fetch fallbacks/XHR/socket transports. */
export function installAuthGuards() {
  const denyNetwork = vi.fn(() => {
    throw new Error("Unmocked authentication transport blocked")
  })
  const denyPersistence = vi.fn(() => {
    throw new Error("Authentication persistence blocked")
  })
  vi.spyOn(http, "request").mockImplementation(denyNetwork)
  vi.spyOn(http, "get").mockImplementation(denyNetwork)
  vi.spyOn(https, "request").mockImplementation(denyNetwork)
  vi.spyOn(https, "get").mockImplementation(denyNetwork)
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(denyNetwork)
  vi.stubGlobal("WebSocket", denyNetwork)
  vi.stubGlobal("EventSource", denyNetwork)
  const restores: (() => void)[] = []
  for (const target of new Set<object>([window, globalThis])) {
    for (const key of ["localStorage", "sessionStorage", "indexedDB", "caches"]) {
      const original = Object.getOwnPropertyDescriptor(target, key)
      Object.defineProperty(target, key, {
        configurable: true,
        get: denyPersistence,
        set: denyPersistence,
      })
      restores.push(() => {
        if (original) Object.defineProperty(target, key, original)
        else Reflect.deleteProperty(target, key)
      })
    }
  }
  vi.spyOn(document, "cookie", "get").mockImplementation(denyPersistence)
  vi.spyOn(document, "cookie", "set").mockImplementation(denyPersistence)
  return {
    finish() {
      for (const restore of restores.reverse()) restore()
      expect(denyNetwork, "No fallback transport may reach a live host").not.toHaveBeenCalled()
      expect(
        denyPersistence,
        "No persistent authentication storage may be accessed",
      ).not.toHaveBeenCalled()
    },
  }
}
