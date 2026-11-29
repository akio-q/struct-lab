import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthRuntime } from "@/lib/auth/runtime-types"
import { installAuthGuards, SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD } from "@/test/auth-test-support"

const observed = vi.hoisted(() => ({
  created: [] as AuthRuntime[],
  factory: vi.fn(),
  sdkLoad: vi.fn(),
}))

vi.mock("@/lib/auth/auth-runtime", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/auth/auth-runtime")>()
  return {
    ...original,
    createAuthRuntime: (...args: Parameters<typeof original.createAuthRuntime>) => {
      observed.factory()
      const runtime = original.createAuthRuntime(...args)
      observed.created.push(runtime)
      return runtime
    },
  }
})

vi.mock("amazon-cognito-identity-js", () => {
  observed.sdkLoad()
  throw new Error("This store-only suite must not load the SDK")
})

let guards: ReturnType<typeof installAuthGuards>

beforeEach(() => {
  vi.resetModules()
  observed.created = []
  observed.factory.mockClear()
  observed.sdkLoad.mockClear()
  guards = installAuthGuards()
})

afterEach(() => {
  for (const runtime of observed.created) runtime.destroy()
  expect(observed.sdkLoad).not.toHaveBeenCalled()
  guards.finish()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe("lazy browser authentication facade", () => {
  it("imports safely on the server without constructing a runtime or loading the SDK", async () => {
    vi.stubGlobal("window", undefined)
    const store = await import("./auth-store")
    expect(store.getBrowserAuthRuntime()).toBeNull()
    expect(store.getAuthSnapshot()).toBe(store.getAuthServerSnapshot())
    expect(store.getAuthServerSnapshot()).toBe(store.getAuthServerSnapshot())
    expect(store.getAuthServerSnapshot()).toEqual({ status: "unauthenticated" })
    const unsubscribe = store.subscribeAuth(vi.fn())
    unsubscribe()
    expect(observed.factory).not.toHaveBeenCalled()
  })

  it("fails server actions safely without retaining authentication state", async () => {
    vi.stubGlobal("window", undefined)
    const { authActions } = await import("./auth-store")
    expect(await authActions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)).toMatchObject({
      error: { code: "browser-required" },
    })
    expect(await authActions.completeNewPassword(SYNTHETIC_PASSWORD, [])).toMatchObject({
      error: { code: "browser-required" },
    })
    expect(await authActions.retryRefresh()).toMatchObject({ error: { code: "browser-required" } })
    expect(() => {
      authActions.cancelChallenge()
      authActions.logout()
    }).not.toThrow()
    expect(observed.factory).not.toHaveBeenCalled()
  })

  it("keeps browser snapshot reads pure and referentially stable before initialization", async () => {
    const store = await import("./auth-store")
    const snapshot = store.getAuthSnapshot()
    for (let index = 0; index < 10; index++) expect(store.getAuthSnapshot()).toBe(snapshot)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(observed.factory).not.toHaveBeenCalled()
  })

  it("creates just one runtime and one pair of lifecycle listeners per browser document", async () => {
    const add = vi.spyOn(window, "addEventListener")
    const remove = vi.spyOn(window, "removeEventListener")
    const store = await import("./auth-store")
    const first = store.subscribeAuth(vi.fn())
    const second = store.subscribeAuth(vi.fn())
    const runtime = store.getBrowserAuthRuntime()
    expect(store.getBrowserAuthRuntime()).toBe(runtime)
    store.authActions.logout()
    first()
    second()
    first()
    expect(observed.factory).toHaveBeenCalledTimes(1)
    for (const event of ["pagehide", "pageshow"]) {
      expect(add.mock.calls.filter(([name]) => name === event)).toHaveLength(1)
      expect(remove.mock.calls.filter(([name]) => name === event)).toHaveLength(0)
    }
    runtime?.destroy()
    runtime?.destroy()
    for (const event of ["pagehide", "pageshow"])
      expect(remove.mock.calls.filter(([name]) => name === event)).toHaveLength(1)
  })

  it("keeps the server snapshot constant even after browser initialization", async () => {
    const store = await import("./auth-store")
    const server = store.getAuthServerSnapshot()
    store.subscribeAuth(vi.fn())()
    expect(store.getAuthServerSnapshot()).toBe(server)
    expect(store.getAuthSnapshot()).toEqual(server)
    expect(store.getAuthSnapshot()).toBe(store.getAuthSnapshot())
  })

  it("retires an obsolete document owner instead of sharing its runtime with a replacement document", async () => {
    const store = await import("./auth-store")
    const first = store.getBrowserAuthRuntime()!
    const destroy = vi.spyOn(first, "destroy")
    vi.stubGlobal("window", {
      document: document.implementation.createHTMLDocument("Synthetic document"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    expect(store.getAuthSnapshot()).toBe(store.getAuthServerSnapshot())
    const second = store.getBrowserAuthRuntime()
    expect(second).not.toBe(first)
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(observed.factory).toHaveBeenCalledTimes(2)
  })

  it("does not initialize authentication through public health or registration operations", async () => {
    const store = await import("./auth-store")
    const { createStudent, getHealth } = await import("@/lib/api/students")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.test")
    const requests: RequestInit[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options: RequestInit) => {
        requests.push(options)
        if (url === "https://api.example.test/health" && options.method === "GET")
          return new Response(JSON.stringify({ status: "ok", service: "struct-lab-backend" }), {
            status: 200,
          })
        if (url === "https://api.example.test/students" && options.method === "POST")
          return new Response(
            JSON.stringify({
              studentId: "synthetic-id",
              fullName: "Synthetic Student",
              group: "TEST",
              createdAt: "2026-11-27T12:00:00Z",
            }),
            { status: 201 },
          )
        throw new Error("Unmatched public API request blocked")
      }),
    )
    await getHealth()
    await createStudent({ fullName: "Synthetic Student", group: "TEST" })
    expect(requests).toHaveLength(2)
    expect(requests.every((request) => !new Headers(request.headers).has("Authorization"))).toBe(
      true,
    )
    expect(observed.factory).not.toHaveBeenCalled()
    expect(store.getAuthSnapshot()).toBe(store.getAuthServerSnapshot())
  })
})
