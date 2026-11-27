import type { BrowserContext, Page } from "@playwright/test"
import { expect } from "./fixtures"
import {
  passwordChallenge,
  srpChallenge,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "../../src/test/cognito-fixtures"

export { passwordChallenge, srpChallenge, SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD, syntheticTokens }

type Body = {
  ClientId?: string
  AuthFlow?: string
  ChallengeName?: string
  AuthParameters?: Record<string, unknown>
  ChallengeResponses?: Record<string, unknown>
  Session?: string
}
type Reply = { body: object; status?: number }

/** Exact endpoint + FIFO operation fixtures. Unmatched traffic never falls through to AWS. */
export async function mockCognito(context: BrowserContext, origin: string) {
  const queue: {
    action: string
    reply: () => Reply | Promise<Reply>
    inspect?: (body: Body) => void
  }[] = []
  const operations: string[] = []
  const unmatched: string[] = []
  await context.route("https://cognito-idp.eu-north-1.amazonaws.com/", async (route) => {
    const request = route.request()
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type,x-amz-target,x-amz-user-agent,cache-control",
      vary: "Origin",
    }
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors })
      return
    }
    const body = request.postDataJSON() as Body
    const operation = request.headers()["x-amz-target"]?.split(".").at(-1) ?? "unknown"
    const action = `${operation}:${body.AuthFlow ?? body.ChallengeName ?? ""}`
    const fixture = queue.shift()
    if (
      request.method() !== "POST" ||
      body.ClientId !== "syntheticClient123" ||
      fixture?.action !== action
    ) {
      unmatched.push(action)
      await route.abort("blockedbyclient")
      return
    }
    operations.push(action)
    fixture.inspect?.(body)
    const reply = await fixture.reply()
    await route.fulfill({
      status: reply.status ?? 200,
      contentType: "application/x-amz-json-1.1",
      headers: cors,
      body: JSON.stringify(reply.body),
    })
  })
  return {
    operations,
    enqueue(
      action: string,
      body: object | (() => Reply | Promise<Reply>),
      status = 200,
      inspect?: (body: Body) => void,
    ) {
      queue.push({
        action,
        reply:
          typeof body === "function"
            ? (body as () => Reply | Promise<Reply>)
            : () => ({ body, status }),
        inspect,
      })
    },
    signIn(body: object = { AuthenticationResult: syntheticTokens() }) {
      queue.push({
        action: "InitiateAuth:USER_SRP_AUTH",
        reply: () => ({ body: srpChallenge() }),
        inspect: (body) => {
          expect(body.AuthParameters?.USERNAME === SYNTHETIC_EMAIL).toBe(true)
          expect(typeof body.AuthParameters?.SRP_A).toBe("string")
          expect(body.AuthParameters?.PASSWORD).toBeUndefined()
        },
      })
      queue.push({ action: "RespondToAuthChallenge:PASSWORD_VERIFIER", reply: () => ({ body }) })
    },
    assertComplete() {
      expect(unmatched, "Unmatched Cognito traffic was blocked").toEqual([])
      expect(queue.length, "Every synthetic Cognito fixture must be consumed").toBe(0)
      expect(operations.some((operation) => /DEVICE|ConfirmDevice/.test(operation))).toBe(false)
    },
  }
}

export async function fillSignIn(page: Page) {
  await page.getByLabel("Email address", { exact: true }).fill(SYNTHETIC_EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(SYNTHETIC_PASSWORD)
}

/** Audit persistent auth keys without recording values or interfering with framework dev preferences. */
export async function installStorageAudit(context: BrowserContext) {
  await context.addInitScript(() => {
    const audit: string[] = []
    Object.defineProperty(window, "__authStorageAudit", { value: audit })
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      const original = Storage.prototype[method]
      Object.defineProperty(Storage.prototype, method, {
        configurable: true,
        value: function (...args: string[]) {
          if (/cognito|LastAuthUser|accessToken|refreshToken|idToken/i.test(args[0])) {
            audit.push(method)
            throw new Error("Persistent authentication storage blocked")
          }
          return Reflect.apply(original, this, args)
        },
      })
    }
  })
}

export async function assertStorageIsolation(page: Page) {
  const result = await page.evaluate(() => {
    const audit = Reflect.get(window, "__authStorageAudit") as string[]
    const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)]
    return {
      audit,
      authKeys: keys.filter((key) =>
        /cognito|LastAuthUser|accessToken|refreshToken|idToken/i.test(key),
      ),
      authCookies: document.cookie
        .split(";")
        .some((cookie) => /cognito|accessToken|refreshToken|idToken/i.test(cookie.split("=")[0])),
    }
  })
  expect(result).toEqual({ audit: [], authKeys: [], authCookies: false })
}
