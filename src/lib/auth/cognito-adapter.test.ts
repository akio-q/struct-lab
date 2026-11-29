import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RequiredAttributeInput } from "@/lib/auth/types"
import {
  configureTestCognito,
  deferred,
  installAuthGuards,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
} from "@/test/auth-test-support"

type Callbacks = {
  onSuccess(session: unknown, deviceConfirmation?: boolean): void
  onFailure(error: unknown): void
  newPasswordRequired(existing: unknown, required: unknown): void
  mfaRequired(): void
  totpRequired(): void
  customChallenge(): void
  mfaSetup(): void
  selectMFAType(): void
}

function mockSdk() {
  const authenticate = vi.fn<(details: { password: string }, callbacks: Callbacks) => void>()
  const complete = vi.fn<(password: string, attributes: object, callbacks: Callbacks) => void>()
  const refresh =
    vi.fn<(token: unknown, callback: (error: unknown, session?: unknown) => void) => void>()
  const pools: { Storage: unknown }[] = []
  const users: { Storage: unknown; Pool: unknown }[] = []
  const flow = vi.fn()
  class FakeSession {
    getAccessToken() {
      return {
        getJwtToken: () => "synthetic-access",
        getExpiration: () => Math.floor(Date.now() / 1000) + 900,
        getIssuedAt: () => Math.floor(Date.now() / 1000),
        payload: { token_use: "access", "cognito:groups": ["teachers"] },
      }
    }
    getIdToken() {
      return {
        getJwtToken: () => "synthetic-id",
        getIssuedAt: () => Math.floor(Date.now() / 1000),
        payload: { token_use: "id" },
      }
    }
    getRefreshToken() {
      return { getToken: () => "synthetic-refresh" }
    }
    getClockDrift() {
      return 0
    }
  }
  const exports = {
    CognitoUserPool: class {
      constructor(options: { Storage: unknown }) {
        pools.push(options)
      }
    },
    CognitoUser: class {
      constructor(options: { Storage: unknown; Pool: unknown }) {
        users.push(options)
      }
      setAuthenticationFlowType = flow
      authenticateUser = authenticate
      completeNewPasswordChallenge = complete
      refreshSession = refresh
      getUsername() {
        return "synthetic-canonical"
      }
    },
    AuthenticationDetails: class {
      password: string
      constructor(options: { Password: string }) {
        this.password = options.Password
      }
    },
    CognitoUserSession: FakeSession,
  }
  const loaded = vi.fn()
  vi.doMock("amazon-cognito-identity-js", () => {
    loaded()
    return exports
  })
  return {
    authenticate,
    complete,
    refresh,
    pools,
    users,
    flow,
    loaded,
    exports,
    session: () => new FakeSession(),
  }
}

let guards: ReturnType<typeof installAuthGuards>
let sdk: ReturnType<typeof mockSdk>
let create: (typeof import("./cognito-adapter"))["createCognitoAttempt"]
let dispose: (() => void)[]

beforeEach(async () => {
  vi.resetModules()
  configureTestCognito()
  guards = installAuthGuards()
  dispose = []
  sdk = mockSdk()
  create = (await import("./cognito-adapter")).createCognitoAttempt
})

afterEach(() => {
  for (const retire of dispose) retire()
  guards.finish()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.doUnmock("amazon-cognito-identity-js")
})

function attempt() {
  const value = create()
  dispose.push(() => value.dispose())
  return value
}

async function signingIn() {
  const value = attempt()
  const pending = value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
  await vi.waitFor(() => expect(sdk.authenticate).toHaveBeenCalledTimes(1))
  return { value, pending, callbacks: sdk.authenticate.mock.calls[0][1] }
}

async function authenticated() {
  const value = await signingIn()
  value.callbacks.onSuccess(sdk.session())
  return { ...value, result: await value.pending }
}

describe("Cognito adapter (mock-only SDK)", () => {
  it("imports/constructs safely on the server and rejects operations without loading SDK", async () => {
    vi.stubGlobal("window", undefined)
    vi.resetModules()
    const adapter = await import("./cognito-adapter")
    const value = adapter.createCognitoAttempt()
    expect(sdk.loaded).not.toHaveBeenCalled()
    expect(await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      kind: "failure",
      error: { code: "browser-required" },
    })
    expect(await value.refresh()).toMatchObject({
      kind: "failure",
      error: { code: "browser-required" },
    })
    expect(sdk.loaded).not.toHaveBeenCalled()
    value.dispose()
  })

  it("validates configuration only when signing in, before SDK loading", async () => {
    vi.stubEnv("NEXT_PUBLIC_COGNITO_CLIENT_ID", "")
    const value = attempt()
    expect(sdk.loaded).not.toHaveBeenCalled()
    expect(await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      kind: "failure",
      error: { code: "configuration-unavailable" },
    })
    expect(sdk.loaded).not.toHaveBeenCalled()
  })

  it("does not initialize authentication for public API requests", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.test")
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ status: "ok", service: "struct-lab-backend" })),
        ),
    )
    const { getHealth } = await import("@/lib/api/students")
    await getHealth()
    expect(sdk.loaded).not.toHaveBeenCalled()
    expect(sdk.pools.length).toBe(0)
  })

  it("prevents initialization and sign-in after disposal during lazy SDK loading", async () => {
    const loading = deferred<void>()
    const entered = deferred<void>()
    vi.doMock("amazon-cognito-identity-js", async () => {
      entered.resolve()
      await loading.promise
      return sdk.exports
    })
    const value = attempt()
    const pending = value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    await entered.promise
    value.dispose()
    expect(await pending).toMatchObject({ kind: "failure", error: { code: "disposed" } })
    loading.resolve()
    await import("amazon-cognito-identity-js")
    await Promise.resolve()
    expect(sdk.pools.length).toBe(0)
    expect(sdk.authenticate).not.toHaveBeenCalled()
  })

  it("passes explicit identical storage to pool and user and preserves password bytes", async () => {
    const { value, callbacks, pending } = await signingIn()
    expect(sdk.pools.length).toBe(1)
    expect(sdk.pools[0]).toMatchObject({ AdvancedSecurityDataCollectionFlag: false })
    expect(sdk.users.length).toBe(1)
    expect(sdk.pools[0].Storage === sdk.users[0].Storage).toBe(true)
    expect(sdk.authenticate.mock.calls[0][0].password === SYNTHETIC_PASSWORD).toBe(true)
    expect(sdk.flow).toHaveBeenCalledWith("USER_SRP_AUTH")
    callbacks.onSuccess(sdk.session())
    expect((await pending).kind).toBe("authenticated")
    expect(JSON.stringify(value)).toBe("{}")
  })

  it("returns an opaque, redacted, revocable private handle", async () => {
    const { value, result } = await authenticated()
    expect(result.kind).toBe("authenticated")
    if (result.kind !== "authenticated") throw new Error("Expected synthetic authentication")
    expect(Object.keys(result.session)).toEqual([])
    expect(JSON.stringify(result).includes("synthetic-access")).toBe(false)
    expect(result.session.readAccessToken() === "synthetic-access").toBe(true)
    expect(result.session.metadata?.teacherHint).toBe(true)
    value.dispose()
    value.dispose()
    expect(result.session.readAccessToken()).toBeNull()
    expect(result.session.metadata).toBeNull()
    expect(await value.refresh()).toMatchObject({ error: { code: "disposed" } })
  })

  it("rejects overlapping operations instead of creating multiple SDK calls", async () => {
    const { value, pending, callbacks } = await signingIn()
    expect(await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      error: { code: "operation-in-progress" },
    })
    expect(await value.refresh()).toMatchObject({ error: { code: "operation-in-progress" } })
    callbacks.onSuccess(sdk.session())
    await pending
    const refresh = value.refresh()
    expect(await value.refresh()).toMatchObject({ error: { code: "operation-in-progress" } })
    expect(sdk.refresh).toHaveBeenCalledTimes(1)
    value.dispose()
    expect((await refresh).kind).toBe("failure")
  })

  it("ignores duplicate/obsolete callbacks, including an old failure during refresh", async () => {
    const { value, result, callbacks } = await authenticated()
    const renewal = value.refresh()
    callbacks.onFailure({ code: "NotAuthorizedException" })
    callbacks.onSuccess(sdk.session())
    callbacks.newPasswordRequired({}, ["name"])
    sdk.refresh.mock.calls[0][1](null, sdk.session())
    expect((await renewal).kind).toBe("authenticated")
    if (result.kind === "authenticated") expect(result.session.readAccessToken()).toBeNull()
  })

  it("settles a disposed operation once and ignores all late callbacks", async () => {
    const { value, pending, callbacks } = await signingIn()
    value.dispose()
    callbacks.onSuccess(sdk.session())
    callbacks.onFailure({ code: "NotAuthorizedException" })
    callbacks.newPasswordRequired({}, ["name"])
    expect(await pending).toMatchObject({ error: { code: "disposed" } })
    expect(await value.completeNewPassword("synthetic", [])).toMatchObject({
      error: { code: "disposed" },
    })
  })

  it("sanitizes synchronous SDK exceptions", async () => {
    sdk.authenticate.mockImplementation(() => {
      throw new Error("synthetic-private-password-detail")
    })
    const result = await attempt().signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
    expect(result).toMatchObject({ error: { code: "authentication-failed" } })
    expect(JSON.stringify(result).includes("synthetic-private")).toBe(false)
  })

  it.each(["mfaRequired", "totpRequired", "customChallenge", "mfaSetup", "selectMFAType"] as const)(
    "fails safely for callback %s without follow-up calls",
    async (callback) => {
      const { value, pending, callbacks } = await signingIn()
      callbacks[callback]()
      expect(await pending).toMatchObject({ error: { code: "unsupported-challenge" } })
      expect(sdk.complete).not.toHaveBeenCalled()
      expect(sdk.refresh).not.toHaveBeenCalled()
      expect(await value.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
        error: { code: "disposed" },
      })
    },
  )

  it("rejects an exposed device-confirmation result without claiming to undo SDK work", async () => {
    const { pending, callbacks } = await signingIn()
    callbacks.onSuccess(sdk.session(), true)
    expect(await pending).toMatchObject({ error: { code: "unsupported-challenge" } })
  })

  it.each([
    [null, ["name"]],
    [{}, ["name", "name"]],
    [{}, ["sub"]],
    [{}, ["email_verified"]],
    [{}, ["custom:role"]],
    [{}, ["userAttributes.name"]],
    [{ name: 123 }, ["name"]],
  ])("rejects malformed/unsupported challenge metadata %#", async (existing, required) => {
    const { pending, callbacks } = await signingIn()
    callbacks.newPasswordRequired(existing, required)
    expect(await pending).toMatchObject({ error: { code: "unsupported-challenge" } })
  })

  it("filters already-valued attributes and allows only locally validated missing inputs", async () => {
    const { value, pending, callbacks } = await signingIn()
    callbacks.newPasswordRequired({ email: "synthetic-existing@example.test" }, ["email", "name"])
    expect(await pending).toEqual({
      kind: "new-password-required",
      requiredAttributes: [{ name: "name", label: "Full name", inputType: "text" }],
    })
    const invalid: readonly (readonly RequiredAttributeInput[])[] = [
      [],
      [{ name: "name", value: "" }],
      [{ name: "email", value: "modified@example.test" }],
      [
        { name: "name", value: "A" },
        { name: "name", value: "B" },
      ],
      [{ name: "userAttributes.name", value: "A" }] as unknown as RequiredAttributeInput[],
    ]
    for (const attributes of invalid) {
      expect(await value.completeNewPassword("synthetic-new", attributes)).toMatchObject({
        error: { code: "invalid-challenge", recovery: "retry-challenge" },
      })
    }
    expect(sdk.complete).not.toHaveBeenCalled()
    const completed = value.completeNewPassword(" synthetic-new ", [
      { name: "name", value: "Synthetic Name" },
    ])
    expect(sdk.complete.mock.calls[0][0] === " synthetic-new ").toBe(true)
    expect(Object.keys(sdk.complete.mock.calls[0][1])).toEqual(["name"])
    sdk.complete.mock.calls[0][2].onSuccess(sdk.session())
    expect((await completed).kind).toBe("authenticated")
  })

  it.each(["InvalidPasswordException", "NotAuthorizedException", "NetworkError"])(
    "retires the challenge after SDK completion failure %s",
    async (code) => {
      const { value, pending, callbacks } = await signingIn()
      callbacks.newPasswordRequired({}, [])
      await pending
      const completion = value.completeNewPassword("synthetic-new", [])
      sdk.complete.mock.calls[0][2].onFailure({ code })
      expect(await completion).toMatchObject({
        error: { code: "invalid-challenge", recovery: "fresh-sign-in" },
      })
      expect(await value.completeNewPassword("synthetic-new", [])).toMatchObject({
        error: { code: "disposed" },
      })
    },
  )

  it("rejects missing/malformed SDK sessions and absent clock-drift support", async () => {
    const { pending, callbacks } = await signingIn()
    const session = sdk.session()
    Object.defineProperty(session, "getClockDrift", { value: undefined })
    callbacks.onSuccess(session)
    expect(await pending).toMatchObject({ error: { code: "invalid-session" } })
  })

  it("keeps a completed recoverable refresh failure distinct from definitive rejection", async () => {
    const { value } = await authenticated()
    const first = value.refresh()
    sdk.refresh.mock.calls[0][1]({ code: "NetworkError" })
    expect(await first).toMatchObject({
      error: { code: "refresh-unavailable", recovery: "retry-refresh" },
    })
    const second = value.refresh()
    sdk.refresh.mock.calls[1][1]({ code: "NotAuthorizedException" })
    expect(await second).toMatchObject({ error: { code: "refresh-rejected" } })
    expect(await value.refresh()).toMatchObject({ error: { code: "disposed" } })
  })
})
