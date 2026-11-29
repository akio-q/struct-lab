import http from "node:http"
import https from "node:https"
import { expect, vi } from "vitest"
export {
  CANONICAL_USERNAME,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
  srpChallenge,
  passwordChallenge,
} from "@/test/cognito-fixtures"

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
