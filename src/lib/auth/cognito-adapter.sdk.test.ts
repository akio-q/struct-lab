import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCognitoAttempt } from "@/lib/auth/cognito-adapter"
import { DisposableMemoryStorage } from "@/lib/auth/memory-storage"
import type { CognitoAttempt } from "@/lib/auth/types"
import {
  CANONICAL_USERNAME,
  configureTestCognito,
  deferred,
  installAuthGuards,
  jsonResponse,
  mockCognitoTransport,
  passwordChallenge,
  serviceError,
  srpChallenge,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "@/test/auth-test-support"

let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof mockCognitoTransport>
let attempts: CognitoAttempt[]

beforeEach(() => {
  configureTestCognito()
  // Date only: SDK crypto and ordinary transport promises execute normally.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-11-27T12:00:00Z"))
  guards = installAuthGuards()
  wire = mockCognitoTransport()
  attempts = []
})

afterEach(() => {
  for (const value of attempts) value.dispose()
  wire.assertComplete()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function attempt() {
  const value = createCognitoAttempt()
  attempts.push(value)
  return value
}

function queueSignIn(response: Response | (() => Response | Promise<Response>)) {
  wire.enqueue("InitiateAuth:USER_SRP_AUTH", jsonResponse(srpChallenge()))
  wire.enqueue("RespondToAuthChallenge:PASSWORD_VERIFIER", response)
}

async function authenticate(options: Parameters<typeof syntheticTokens>[0] = {}) {
  const tokens = syntheticTokens(options)
  queueSignIn(jsonResponse({ AuthenticationResult: tokens }))
  const value = attempt()
  const result = await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
  expect(result.kind).toBe("authenticated")
  if (result.kind !== "authenticated") throw new Error("Synthetic SDK sign-in failed")
  return { value, result, tokens }
}

const accessKey = `CognitoIdentityServiceProvider.syntheticClient123.${CANONICAL_USERNAME}.accessToken`

function storageContext(value: unknown): DisposableMemoryStorage {
  if (!(value instanceof DisposableMemoryStorage))
    throw new Error("Expected isolated SDK memory storage")
  return value
}

describe("actual Cognito SDK with mocked transport", () => {
  it("loads exact 6.3.22 without mocking authentication methods or accessing persistent storage", async () => {
    const { default: metadata } = await import("amazon-cognito-identity-js/package.json")
    const sdk = await import("amazon-cognito-identity-js")
    expect(metadata.version).toBe("6.3.22")
    expect(vi.isMockFunction(sdk.CognitoUser.prototype.authenticateUser)).toBe(false)
    expect(vi.isMockFunction(sdk.CognitoUser.prototype.refreshSession)).toBe(false)
    await authenticate()
  })

  it("runs actual SRP, uses the canonical username and caches before delivering success", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const tokens = syntheticTokens({ drift: 120 })
    queueSignIn(jsonResponse({ AuthenticationResult: tokens }))
    let cachedBeforeOutcome = false
    const result = await attempt()
      .signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      .then((outcome) => {
        cachedBeforeOutcome = writes.mock.calls.some(([key]) => key === accessKey)
        return outcome
      })
    expect(cachedBeforeOutcome).toBe(true)
    expect(result.kind).toBe("authenticated")
    if (result.kind !== "authenticated") throw new Error("Expected synthetic session")
    expect(result.session.metadata).toEqual({
      accessExpiresAt: tokens.accessExpiresAt,
      clockDrift: 120,
      teacherHint: true,
    })
    expect(result.session.readAccessToken() === tokens.AccessToken).toBe(true)
    expect(JSON.stringify(result).includes(tokens.AccessToken)).toBe(false)
    expect(wire.requests.map((item) => item.action)).toEqual([
      "InitiateAuth:USER_SRP_AUTH",
      "RespondToAuthChallenge:PASSWORD_VERIFIER",
    ])
    expect(wire.requests[0].body.AuthParameters?.USERNAME === SYNTHETIC_EMAIL).toBe(true)
    expect(typeof wire.requests[0].body.AuthParameters?.SRP_A).toBe("string")
    expect(wire.requests[0].body.AuthParameters?.PASSWORD).toBeUndefined()
    expect(wire.requests[1].body.ChallengeResponses?.USERNAME === CANONICAL_USERNAME).toBe(true)
    expect(typeof wire.requests[1].body.ChallengeResponses?.PASSWORD_CLAIM_SIGNATURE).toBe("string")
    expect(writes.mock.calls.some(([key]) => key.includes(SYNTHETIC_EMAIL))).toBe(false)
    expect(new Set(writes.mock.contexts).size).toBe(1)
  })

  it.each([
    { groups: ["Teachers"] },
    { groups: ["TEACHERS"] },
    { groups: [] },
    { groups: "teachers" },
  ])("does not elevate a non-exact/malformed group hint %#", async ({ groups }) => {
    const { result } = await authenticate({ groups })
    expect(result.session.metadata?.teacherHint).toBe(false)
  })

  it("uses separate storage for attempts and disposal cannot clear another attempt", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const first = await authenticate()
    const second = await authenticate({ drift: 30 })
    const stores = [...new Set(writes.mock.contexts)].map(storageContext)
    expect(stores.length).toBe(2)
    first.value.dispose()
    expect(first.result.session.readAccessToken()).toBeNull()
    expect(second.result.session.readAccessToken() === second.tokens.AccessToken).toBe(true)
    expect(stores[0].getItem(accessKey)).toBeNull()
    expect(stores[1].getItem(accessKey) === second.tokens.AccessToken).toBe(true)
  })

  it("completes NEW_PASSWORD_REQUIRED on the canonical user with missing attributes only", async () => {
    queueSignIn(jsonResponse(passwordChallenge(["email", "name"], { email: SYNTHETIC_EMAIL })))
    const value = attempt()
    const challenge = await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(challenge).toEqual({
      kind: "new-password-required",
      requiredAttributes: [{ name: "name", label: "Full name", inputType: "text" }],
    })
    expect(JSON.stringify(challenge).includes(SYNTHETIC_EMAIL)).toBe(false)
    expect(JSON.stringify(challenge).includes("synthetic-password-session")).toBe(false)
    wire.enqueue(
      "RespondToAuthChallenge:NEW_PASSWORD_REQUIRED",
      jsonResponse({ AuthenticationResult: syntheticTokens() }),
    )
    const result = await value.completeNewPassword(" Synthetic-Replacement2! ", [
      { name: "name", value: "Synthetic Teacher" },
    ])
    expect(result.kind).toBe("authenticated")
    const request = wire.requests[2].body
    expect(Object.keys(request.ChallengeResponses ?? {}).sort()).toEqual([
      "NEW_PASSWORD",
      "USERNAME",
      "userAttributes.name",
    ])
    expect(request.ChallengeResponses?.NEW_PASSWORD === " Synthetic-Replacement2! ").toBe(true)
    expect(request.ChallengeResponses?.USERNAME === CANONICAL_USERNAME).toBe(true)
    expect(request.ChallengeResponses?.["userAttributes.name"] === "Synthetic Teacher").toBe(true)
    expect(request.Session === "synthetic-password-session").toBe(true)
  })

  it.each(["SMS_MFA", "SOFTWARE_TOKEN_MFA", "MFA_SETUP", "SELECT_MFA_TYPE", "CUSTOM_CHALLENGE"])(
    "rejects actual SDK callback for %s with no speculative follow-up",
    async (ChallengeName) => {
      queueSignIn(
        jsonResponse({
          ChallengeName,
          Session: "synthetic-unsupported-session",
          ChallengeParameters: {},
        }),
      )
      const result = await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      expect(result).toMatchObject({ error: { code: "unsupported-challenge" } })
      expect(wire.requests.length).toBe(2)
    },
  )

  it.each(["sub", "email_verified", "custom:role"])(
    "rejects unsupported required attribute %s",
    async (name) => {
      queueSignIn(jsonResponse(passwordChallenge([name], {})))
      expect(await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
        error: { code: "unsupported-challenge" },
      })
      expect(wire.requests.length).toBe(2)
    },
  )

  it("retires an expired challenge without attempting reuse", async () => {
    queueSignIn(jsonResponse(passwordChallenge([], {})))
    const value = attempt()
    await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    wire.enqueue(
      "RespondToAuthChallenge:NEW_PASSWORD_REQUIRED",
      serviceError("NotAuthorizedException"),
    )
    expect(await value.completeNewPassword("Synthetic-Replacement2!", [])).toMatchObject({
      error: { code: "invalid-challenge", recovery: "fresh-sign-in" },
    })
    expect(await value.completeNewPassword("Synthetic-Replacement2!", [])).toMatchObject({
      error: { code: "disposed" },
    })
  })

  it.each(["UserNotFoundException", "NotAuthorizedException", "PasswordResetRequiredException"])(
    "sanitizes actual SDK service failure %s",
    async (code) => {
      wire.enqueue("InitiateAuth:USER_SRP_AUTH", serviceError(code))
      const result = await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      expect(result).toMatchObject({
        error: {
          code:
            code === "PasswordResetRequiredException"
              ? "unsupported-challenge"
              : "authentication-failed",
        },
      })
      expect(JSON.stringify(result).includes("Synthetic sensitive detail")).toBe(false)
      expect(JSON.stringify(result).includes(code)).toBe(false)
    },
  )

  it("reports transient sign-in service failure without an application retry", async () => {
    wire.enqueue("InitiateAuth:USER_SRP_AUTH", serviceError("TooManyRequestsException"))
    const result = await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(result).toMatchObject({ error: { code: "authentication-unavailable" } })
    expect(wire.requests.length).toBe(1)
  })

  it("fails closed on an unexpected SDK challenge response", async () => {
    queueSignIn(
      jsonResponse({ ChallengeName: "UNEXPECTED_CHALLENGE", Session: "synthetic-unknown" }),
    )
    expect((await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).kind).toBe("failure")
    expect(wire.requests.length).toBe(2)
  })

  it.each(["access", "refresh"])("rejects missing or malformed %s credentials", async (field) => {
    const tokens = syntheticTokens()
    queueSignIn(
      jsonResponse({
        AuthenticationResult: {
          ...tokens,
          ...(field === "access"
            ? { AccessToken: "synthetic.invalid.fixture" }
            : { RefreshToken: "" }),
        },
      }),
    )
    expect(await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      error: { code: "invalid-session" },
    })
  })

  it("forces refresh while access remains valid and preserves an omitted refresh credential", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const { value, result } = await authenticate()
    const renewed = syntheticTokens({ drift: 15, omitRefresh: true })
    wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", jsonResponse({ AuthenticationResult: renewed }))
    const refresh = await value.refresh()
    expect(refresh.kind).toBe("authenticated")
    expect(wire.requests[2].body.AuthFlow).toBe("REFRESH_TOKEN_AUTH")
    expect(
      wire.requests[2].body.AuthParameters?.REFRESH_TOKEN === "synthetic-refresh-credential",
    ).toBe(true)
    expect(result.session.readAccessToken()).toBeNull()
    if (refresh.kind !== "authenticated") throw new Error("Expected synthetic renewal")
    expect(refresh.session.metadata?.accessExpiresAt).toBe(renewed.accessExpiresAt)
    expect(refresh.session.metadata?.clockDrift).toBe(15)
    expect(
      writes.mock.calls.some(
        ([key, value]) => key.endsWith(".refreshToken") && value === "synthetic-refresh-credential",
      ),
    ).toBe(true)
    expect(writes.mock.calls.every(([key]) => !key.includes(SYNTHETIC_EMAIL))).toBe(true)
    expect(wire.requests.every((request) => !/DEVICE|ConfirmDevice/.test(request.action))).toBe(
      true,
    )
  })

  it.each(["NotAuthorizedException", "InternalErrorException", "ResourceNotFoundException"])(
    "preserves internal refresh retries and classifies %s without an application loop",
    async (code) => {
      const { value } = await authenticate()
      vi.useFakeTimers()
      for (let index = 0; index < 6; index++)
        wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", serviceError(code))
      const pending = value.refresh()
      await vi.runAllTimersAsync()
      const result = await pending
      expect(result).toMatchObject({
        error: {
          code: code === "NotAuthorizedException" ? "refresh-rejected" : "refresh-unavailable",
        },
      })
      expect(
        wire.requests.filter((request) => request.action === "InitiateAuth:REFRESH_TOKEN_AUTH")
          .length,
      ).toBe(6)
    },
  )

  it("treats actual SDK fetch failures as recoverable, not definitive token rejection", async () => {
    const { value } = await authenticate()
    vi.useFakeTimers()
    for (let index = 0; index < 6; index++) {
      wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", () => {
        throw new TypeError("Synthetic offline transport")
      })
    }
    const pending = value.refresh()
    await vi.runAllTimersAsync()
    expect(await pending).toMatchObject({
      error: { code: "refresh-unavailable", recovery: "retry-refresh" },
    })
  })

  it("ignores late successful SDK cache writes after sign-in disposal while B succeeds", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const delayed = deferred<Response>()
    queueSignIn(() => delayed.promise)
    const first = attempt()
    const pending = first.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    await vi.waitFor(() => expect(wire.requests.length).toBe(2))
    first.dispose()
    expect(await pending).toMatchObject({ error: { code: "disposed" } })
    const second = await authenticate({ drift: 30 })
    delayed.resolve(jsonResponse({ AuthenticationResult: syntheticTokens() }))
    await vi.waitFor(() => expect(new Set(writes.mock.contexts).size).toBe(2))
    const oldStore = storageContext(
      writes.mock.contexts.find((store) => store !== writes.mock.contexts[0]),
    )
    expect(oldStore.getItem(accessKey)).toBeNull()
    expect(second.result.session.readAccessToken() === second.tokens.AccessToken).toBe(true)
    expect(
      storageContext(writes.mock.contexts[0]).getItem(accessKey) === second.tokens.AccessToken,
    ).toBe(true)
  })

  it("discards a late refresh result and cache writes without contaminating B", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const first = await authenticate()
    const firstStore = storageContext(writes.mock.contexts[0])
    const delayed = deferred<Response>()
    wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", () => delayed.promise)
    const pending = first.value.refresh()
    await vi.waitFor(() => expect(wire.requests.length).toBe(3))
    first.value.dispose()
    expect(await pending).toMatchObject({ error: { code: "disposed" } })
    const second = await authenticate({ drift: 30 })
    const count = writes.mock.calls.length
    delayed.resolve(jsonResponse({ AuthenticationResult: syntheticTokens({ omitRefresh: true }) }))
    await vi.waitFor(() => expect(writes.mock.calls.length).toBeGreaterThan(count))
    expect(firstStore.getItem(accessKey)).toBeNull()
    expect(second.result.session.readAccessToken() === second.tokens.AccessToken).toBe(true)
  })

  it("does not let a delayed failure from disposed A invalidate successful B", async () => {
    const delayed = deferred<Response>()
    queueSignIn(() => delayed.promise)
    const first = attempt()
    const pending = first.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    await vi.waitFor(() => expect(wire.requests.length).toBe(2))
    first.dispose()
    await pending
    const second = await authenticate()
    let failureBodyRead = false
    const rejection = serviceError("NotAuthorizedException")
    const read = rejection.json.bind(rejection)
    vi.spyOn(rejection, "json").mockImplementation(async () => {
      const body: unknown = await read()
      failureBodyRead = true
      return body
    })
    delayed.resolve(rejection)
    await vi.waitFor(() => expect(failureBodyRead).toBe(true))
    expect(second.result.session.metadata?.teacherHint).toBe(true)
    expect(second.result.session.readAccessToken() === second.tokens.AccessToken).toBe(true)
  })
})

describe("documented SDK-managed device diagnostics (not application-initiated)", () => {
  it("reproduces internal DEVICE_SRP_AUTH before an application outcome", async () => {
    const delayed = deferred<Response>()
    queueSignIn(
      jsonResponse({
        ChallengeName: "DEVICE_SRP_AUTH",
        Session: "synthetic-device-session",
        ChallengeParameters: {},
      }),
    )
    wire.enqueue("RespondToAuthChallenge:DEVICE_SRP_AUTH", () => delayed.promise)
    let delivered = false
    const pending = attempt()
      .signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      .then((outcome) => {
        delivered = true
        return outcome
      })
    // The only caller is signIn(); actual SDK code generates the third request.
    await vi.waitFor(() => expect(wire.requests.length).toBe(3))
    expect(delivered).toBe(false)
    delayed.resolve(serviceError("NotAuthorizedException"))
    await pending
    expect(delivered).toBe(true)
    expect(wire.requests[2].action).toBe("RespondToAuthChallenge:DEVICE_SRP_AUTH")
  })

  it("reproduces ConfirmDevice before exposing unsupported confirmation to the adapter", async () => {
    const delayed = deferred<Response>()
    queueSignIn(
      jsonResponse({
        AuthenticationResult: {
          ...syntheticTokens(),
          NewDeviceMetadata: { DeviceGroupKey: "synthetic-group", DeviceKey: "synthetic-device" },
        },
      }),
    )
    wire.enqueue("ConfirmDevice:", () => delayed.promise)
    let delivered = false
    const pending = attempt()
      .signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      .then((outcome) => {
        delivered = true
        return outcome
      })
    await vi.waitFor(() => expect(wire.requests.length).toBe(3))
    expect(delivered).toBe(false)
    delayed.resolve(jsonResponse({ UserConfirmationNecessary: true }))
    expect(await pending).toMatchObject({ error: { code: "unsupported-challenge" } })
  })

  it("disposes delayed device metadata writes without persistence or contamination of B", async () => {
    const writes = vi.spyOn(DisposableMemoryStorage.prototype, "setItem")
    const delayed = deferred<Response>()
    queueSignIn(
      jsonResponse({
        AuthenticationResult: {
          ...syntheticTokens(),
          NewDeviceMetadata: { DeviceGroupKey: "synthetic-group", DeviceKey: "synthetic-device" },
        },
      }),
    )
    wire.enqueue("ConfirmDevice:", () => delayed.promise)
    const first = attempt()
    const pending = first.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    await vi.waitFor(() => expect(wire.requests.length).toBe(3))
    const oldStore = storageContext(writes.mock.contexts[0])
    first.dispose()
    expect(await pending).toMatchObject({ error: { code: "disposed" } })
    const second = await authenticate({ drift: 30 })
    delayed.resolve(jsonResponse({ UserConfirmationNecessary: true }))
    await vi.waitFor(() =>
      expect(writes.mock.calls.some(([key]) => key.endsWith(".deviceKey"))).toBe(true),
    )
    expect(oldStore.getItem(accessKey)).toBeNull()
    expect(
      oldStore.getItem(
        `CognitoIdentityServiceProvider.syntheticClient123.${CANONICAL_USERNAME}.deviceKey`,
      ),
    ).toBeNull()
    expect(second.result.session.readAccessToken() === second.tokens.AccessToken).toBe(true)
  })
})
