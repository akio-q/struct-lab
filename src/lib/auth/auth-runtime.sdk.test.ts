import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AUTH_TIMING, createAuthRuntime } from "@/lib/auth/auth-runtime"
import { DisposableMemoryStorage } from "@/lib/auth/memory-storage"
import type { AccessCredential, AuthRuntime } from "@/lib/auth/runtime-types"
import {
  CANONICAL_USERNAME,
  configureTestCognito,
  deferred,
  installAuthGuards,
  jsonResponse,
  mockCognitoTransport,
  passwordChallenge,
  srpChallenge,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "@/test/auth-test-support"

let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof mockCognitoTransport>
let runtime: AuthRuntime
let timers: { active: boolean; at: number; callback(): void }[]

beforeEach(() => {
  configureTestCognito()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-11-27T12:00:00Z"))
  guards = installAuthGuards()
  wire = mockCognitoTransport()
  timers = []
  runtime = createAuthRuntime({
    monotonicNow: () => Date.now(),
    schedule: (callback, delay) => {
      const timer = { active: true, at: Date.now() + delay, callback }
      timers.push(timer)
      return () => {
        timer.active = false
      }
    },
  })
})

afterEach(() => {
  runtime.destroy()
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function advance(ms: number) {
  vi.setSystemTime(Date.now() + ms)
  for (const timer of timers.filter((timer) => timer.active && timer.at <= Date.now())) {
    timer.active = false
    timer.callback()
  }
}

function queueSignIn(response: Response) {
  wire.enqueue("InitiateAuth:USER_SRP_AUTH", jsonResponse(srpChallenge()))
  wire.enqueue("RespondToAuthChallenge:PASSWORD_VERIFIER", response)
}

async function authenticate() {
  const tokens = syntheticTokens()
  queueSignIn(jsonResponse({ AuthenticationResult: tokens }))
  expect(await runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toEqual({
    kind: "completed",
  })
  return tokens
}

async function credential(): Promise<AccessCredential> {
  const result = await runtime.credentials.acquire()
  if (result.kind !== "credential") throw new Error("Expected synthetic SDK credential capability")
  return result.credential
}

const accessKey = `CognitoIdentityServiceProvider.syntheticClient123.${CANONICAL_USERNAME}.accessToken`

function storage(value: unknown): DisposableMemoryStorage {
  if (!(value instanceof DisposableMemoryStorage))
    throw new Error("Expected disposable SDK storage")
  return value
}

describe("runtime with actual Cognito SDK and fail-closed mocked transport", () => {
  it("acquires a usable access credential after real 6.3.22 SRP without publishing SDK data", async () => {
    const sdk = await import("amazon-cognito-identity-js")
    const { default: metadata } = await import("amazon-cognito-identity-js/package.json")
    expect(metadata.version).toBe("6.3.22")
    expect(vi.isMockFunction(sdk.CognitoUser.prototype.authenticateUser)).toBe(false)
    expect(vi.isMockFunction(sdk.CognitoUser.prototype.refreshSession)).toBe(false)
    const tokens = await authenticate()
    const access = await credential()
    expect(access.readAccessToken() === tokens.AccessToken).toBe(true)
    expect(runtime.getSnapshot()).toEqual({ status: "authenticated", teacherHint: true })
    for (const privateValue of [
      tokens.AccessToken,
      tokens.IdToken,
      tokens.RefreshToken!,
      CANONICAL_USERNAME,
      SYNTHETIC_EMAIL,
      SYNTHETIC_PASSWORD,
    ])
      expect(JSON.stringify(runtime.getSnapshot()).includes(privateValue)).toBe(false)
    expect(Object.keys(access)).toEqual([])
    expect(wire.requests.map((request) => request.action)).toEqual([
      "InitiateAuth:USER_SRP_AUTH",
      "RespondToAuthChallenge:PASSWORD_VERIFIER",
    ])
  })

  it("single-flights an actual forced refresh and reuses its accepted revision for a delayed rejection", async () => {
    await authenticate()
    const original = await credential()
    const started = deferred<void>()
    const response = deferred<Response>()
    wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", () => {
      started.resolve()
      return response.promise
    })
    const first = runtime.credentials.renewRejected(original.identity)
    const second = runtime.credentials.acquire()
    await started.promise
    expect(original.readAccessToken()).toBeNull()
    const tokens = syntheticTokens({ drift: 15, omitRefresh: true })
    response.resolve(jsonResponse({ AuthenticationResult: tokens }))
    const results = await Promise.all([first, second])
    expect(
      results.every(
        (result) =>
          result.kind === "credential" &&
          result.credential.readAccessToken() === tokens.AccessToken,
      ),
    ).toBe(true)
    const delayed = await runtime.credentials.renewRejected(original.identity)
    expect(
      delayed.kind === "credential" && delayed.credential.readAccessToken() === tokens.AccessToken,
    ).toBe(true)
    expect(
      wire.requests.filter((request) => request.action === "InitiateAuth:REFRESH_TOKEN_AUTH"),
    ).toHaveLength(1)
    expect(runtime.credentials.isCurrent(original.identity)).toBe(false)
  })

  it("preserves the real SDK password challenge through a correctable local failure and completion", async () => {
    queueSignIn(jsonResponse(passwordChallenge()))
    await runtime.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(runtime.getSnapshot()).toMatchObject({ status: "new-password-required", pending: false })
    expect(await runtime.actions.completeNewPassword("Synthetic-Replacement1!", [])).toMatchObject({
      error: { recovery: "retry-challenge" },
    })
    expect(wire.requests).toHaveLength(2)
    wire.enqueue(
      "RespondToAuthChallenge:NEW_PASSWORD_REQUIRED",
      jsonResponse({ AuthenticationResult: syntheticTokens() }),
    )
    expect(
      await runtime.actions.completeNewPassword(" Synthetic-Replacement1! ", [
        { name: "name", value: "Synthetic Name" },
      ]),
    ).toEqual({ kind: "completed" })
    expect((await credential()).isCurrent()).toBe(true)
    expect(wire.requests[2].body.ChallengeResponses?.USERNAME === CANONICAL_USERNAME).toBe(true)
    expect(JSON.stringify(runtime.getSnapshot()).includes("synthetic-password-session")).toBe(false)
  })

  it.each(["timeout", "logout"] as const)(
    "settles joined callers after %s and ignores late actual SDK cache writes while B stays current",
    async (reason) => {
      const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
      await authenticate()
      const firstStore = storage(writes.mock.contexts[0])
      const original = await credential()
      const started = deferred<void>()
      const response = deferred<Response>()
      wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", () => {
        started.resolve()
        return response.promise
      })
      const joined = [
        runtime.credentials.renewRejected(original.identity),
        runtime.credentials.acquire(),
        runtime.credentials.acquire(),
      ]
      await started.promise
      if (reason === "timeout") advance(AUTH_TIMING.refreshMs)
      else runtime.actions.logout()
      const results = await Promise.all(joined)
      expect(
        results.every((result) => result.kind === (reason === "timeout" ? "failure" : "obsolete")),
      ).toBe(true)
      if (reason === "timeout")
        expect(results[0]).toMatchObject({
          error: { code: "operation-timeout", recovery: "fresh-sign-in" },
        })
      expect(firstStore.getItem(accessKey)).toBeNull()
      expect(original.readAccessToken()).toBeNull()
      const secondTokens = await authenticate()
      const second = await credential()
      const snapshot = runtime.getSnapshot()
      const count = writes.mock.calls.length
      response.resolve(
        jsonResponse({ AuthenticationResult: syntheticTokens({ drift: 30, omitRefresh: true }) }),
      )
      await vi.waitFor(() => expect(writes.mock.calls.length).toBeGreaterThan(count))
      expect(firstStore.getItem(accessKey)).toBeNull()
      expect(second.readAccessToken() === secondTokens.AccessToken).toBe(true)
      expect(runtime.getSnapshot()).toBe(snapshot)
      expect(runtime.credentials.isCurrent(second.identity)).toBe(true)
      expect(timers.filter((timer) => timer.active)).toHaveLength(1)
      expect(wire.requests.some((request) => /DEVICE|ConfirmDevice/.test(request.action))).toBe(
        false,
      )
    },
  )
})
