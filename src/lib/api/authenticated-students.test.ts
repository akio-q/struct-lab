import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createAuthenticatedStudentsAdapter,
  listAuthenticatedStudents,
  readStudentsPageForPublication,
  type GuardedStudentsPage,
} from "@/lib/api/authenticated-students"
import { ApiError, httpError } from "@/lib/api/errors"
import { createStudent, getHealth, type ListStudentsOptions } from "@/lib/api/students"
import type { ListStudentsResponse } from "@/lib/api/types"
import type { AccessCredential, AuthRuntime, CredentialResult } from "@/lib/auth/runtime-types"
import { authFailure } from "@/lib/auth/errors"
import {
  acquire,
  API_ORIGIN,
  controlledPromise,
  flush,
  listingHarness,
  listingWire,
  PAGE,
  STUDENT,
} from "@/test/authenticated-students-support"
import { installAuthGuards, jsonResponse } from "@/test/auth-test-support"

const observed = vi.hoisted(() => ({ getRuntime: vi.fn(), sdkLoad: vi.fn() }))
vi.mock("@/lib/auth/auth-store", () => ({ getBrowserAuthRuntime: observed.getRuntime }))
vi.mock("amazon-cognito-identity-js", () => {
  observed.sdkLoad()
  throw new Error("Adapter unit tests must not load the SDK")
})

let guards: ReturnType<typeof installAuthGuards>
let wire: ReturnType<typeof listingWire>
let harnesses: ReturnType<typeof listingHarness>[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_ORIGIN)
  observed.getRuntime.mockReset()
  observed.sdkLoad.mockClear()
  guards = installAuthGuards()
  wire = listingWire()
  harnesses = []
})

afterEach(async () => {
  for (const value of harnesses) value.h.runtime.destroy()
  await flush()
  wire.assertComplete()
  expect(observed.sdkLoad).not.toHaveBeenCalled()
  guards.finish()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function authenticated(remaining = 900) {
  const value = listingHarness()
  harnesses.push(value)
  const session = await value.signIn(remaining)
  observed.getRuntime.mockReturnValue(value.h.runtime)
  return { ...value, ...session }
}

function wrapped(
  runtime: AuthRuntime,
  overrides: Partial<AuthRuntime["credentials"]>,
): AuthRuntime {
  return {
    ...runtime,
    destroy: () => runtime.destroy(),
    credentials: { ...runtime.credentials, ...overrides },
  }
}

describe("authenticated adapter browser and preflight boundary", () => {
  it("imports and executes safely under SSR without runtime/SDK/network initialization", async () => {
    vi.stubGlobal("window", undefined)
    vi.resetModules()
    const adapterModule = await import("./authenticated-students")
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(await adapterModule.listAuthenticatedStudents()).toEqual({
      kind: "failure",
      error: { kind: "browser-required", status: null },
    })
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("does not initialize authentication just by constructing the internal adapter", () => {
    createAuthenticatedStudentsAdapter()
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it.each([
    "",
    "not-an-origin",
    "http://api.example.test",
    "https://user:password@api.example.test",
    "https://api.example.test/path",
  ])("rejects missing/invalid API configuration before credential work (%s)", async (baseUrl) => {
    const { attempt } = await authenticated(60)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", baseUrl)
    expect(await listAuthenticatedStudents()).toEqual({
      kind: "failure",
      error: { kind: "configuration", status: null },
    })
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it.each([0, -1, 101, 1.5, Number.NaN, Infinity])(
    "validates limit %s before auth initialization",
    async (limit) => {
      expect(await listAuthenticatedStudents({ limit })).toEqual({
        kind: "failure",
        error: { kind: "validation", status: null },
      })
      expect(observed.getRuntime).not.toHaveBeenCalled()
      expect(wire.fetch).not.toHaveBeenCalled()
    },
  )

  it.each([null, 42, {}])("validates a non-string cursor before auth (%s)", async (cursor) => {
    expect(await listAuthenticatedStudents({ cursor: cursor as unknown as string })).toEqual({
      kind: "failure",
      error: { kind: "validation", status: null },
    })
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it.each([0, -1, Number.NaN, Infinity, 2_147_483_648])(
    "rejects an unbounded/invalid protected timeout (%s)",
    async (timeoutMs) => {
      expect(await listAuthenticatedStudents({ timeoutMs })).toEqual({
        kind: "failure",
        error: { kind: "validation", status: null },
      })
      expect(observed.getRuntime).not.toHaveBeenCalled()
      expect(wire.fetch).not.toHaveBeenCalled()
    },
  )

  it("preserves existing empty opaque cursor validation rather than inventing cursor parsing", async () => {
    const { attempt } = await authenticated()
    wire.reply({}, 400)
    expect(await listAuthenticatedStudents({ limit: 100, cursor: "" })).toEqual({
      kind: "failure",
      error: { kind: "http", status: 400 },
    })
    expect(new URL(String(wire.fetch.mock.calls[0][0])).searchParams.get("cursor")).toBe("")
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("an already-aborted call never acquires a runtime", async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await listAuthenticatedStudents({ signal: controller.signal })).toEqual({
      kind: "cancelled",
    })
    expect(observed.getRuntime).not.toHaveBeenCalled()
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("fails safely if no browser runtime is available", async () => {
    observed.getRuntime.mockReturnValue(null)
    expect(await listAuthenticatedStudents()).toEqual({
      kind: "failure",
      error: { kind: "browser-required", status: null },
    })
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("public health and registration never acquire auth or attach Authorization", async () => {
    const requests: RequestInit[] = []
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      requests.push(init)
      if (url === `${API_ORIGIN}/health` && init.method === "GET")
        return jsonResponse({ status: "ok", service: "struct-lab-backend" })
      if (url === `${API_ORIGIN}/students` && init.method === "POST")
        return jsonResponse(STUDENT, 201)
      throw new Error("Unmatched public transport blocked")
    })
    vi.stubGlobal("fetch", fetch)
    await getHealth()
    await createStudent({ fullName: STUDENT.fullName, group: STUDENT.group })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(requests.every((request) => !new Headers(request.headers).has("Authorization"))).toBe(
      true,
    )
    expect(observed.getRuntime).not.toHaveBeenCalled()
  })
})

describe("authenticated adapter bounded capability hand-off", () => {
  it("reacquires only once when an initially delayed capability enters the safety window", async () => {
    const { h, attempt, advance, renew } = await authenticated(61)
    const original = await acquire(h.runtime)
    const delayed = controlledPromise<CredentialResult>()
    const acquisition = vi
      .fn(() => h.runtime.credentials.acquire())
      .mockImplementationOnce(() => delayed.promise)
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    const pending = list()
    advance(1000)
    delayed.resolve({ kind: "credential", credential: original })
    await flush()
    expect(acquisition).toHaveBeenCalledTimes(2)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
    wire.reply()
    renew()
    expect((await pending).kind).toBe("page")
    expect(acquisition).toHaveBeenCalledTimes(2)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("does not loop if both initial acquisition capabilities are unusable", async () => {
    const { h, advance, attempt } = await authenticated(61)
    const original = await acquire(h.runtime)
    advance(1000)
    const acquisition = vi.fn(async (): Promise<CredentialResult> => ({
      kind: "credential",
      credential: original,
    }))
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    expect(await list()).toEqual({ kind: "obsolete" })
    expect(acquisition).toHaveBeenCalledTimes(2)
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("reacquires a superseding same-generation revision before the first GET", async () => {
    const { h, attempt, renew } = await authenticated()
    const old = await acquire(h.runtime)
    const delayed = controlledPromise<CredentialResult>()
    const acquisition = vi
      .fn(() => h.runtime.credentials.acquire())
      .mockImplementationOnce(() => delayed.promise)
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    const pending = list()
    const replacement = h.runtime.credentials.renewRejected(old.identity)
    renew()
    await replacement
    wire.reply()
    delayed.resolve({ kind: "credential", credential: old })
    expect((await pending).kind).toBe("page")
    expect(acquisition).toHaveBeenCalledTimes(2)
    expect(wire.header() === "Bearer synthetic-access-replacement").toBe(true)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
  })

  it("never reacquires into a new authentication generation", async () => {
    const value = await authenticated()
    const old = await acquire(value.h.runtime)
    const delayed = controlledPromise<CredentialResult>()
    const acquisition = vi.fn(() => delayed.promise)
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(value.h.runtime, { acquire: acquisition }),
    })
    const pending = list()
    await value.signIn()
    expect(await pending).toEqual({ kind: "obsolete" })
    delayed.resolve({ kind: "credential", credential: old })
    await flush()
    expect(acquisition).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
  })

  it("cancels promptly during bounded reacquisition and contains its late rejection", async () => {
    const { h, advance, attempt } = await authenticated(61)
    const old = await acquire(h.runtime)
    advance(1000)
    const delayed = controlledPromise<CredentialResult>()
    const acquisition = vi
      .fn(() => delayed.promise)
      .mockResolvedValueOnce({ kind: "credential", credential: old })
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    const controller = new AbortController()
    const pending = list({ signal: controller.signal })
    await flush()
    expect(acquisition).toHaveBeenCalledTimes(2)
    controller.abort()
    expect(await pending).toEqual({ kind: "cancelled" })
    delayed.reject(new Error("synthetic late acquisition failure"))
    await flush()
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("stops after an unusable first-401 replacement; never acquires or renews again", async () => {
    const { h, attempt, renew, advance } = await authenticated()
    const delivered = controlledPromise<void>()
    const acquisition = vi.fn(() => h.runtime.credentials.acquire())
    const renewal = vi.fn(async (identity: AccessCredential["identity"]) => {
      const result = await h.runtime.credentials.renewRejected(identity)
      await delivered.promise
      return result
    })
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition, renewRejected: renewal }),
    })
    wire.reply({}, 401)
    const pending = list()
    await flush()
    renew()
    await flush()
    advance(840_000, false)
    delivered.resolve()
    expect(await pending).toEqual({ kind: "obsolete" })
    expect(acquisition).toHaveBeenCalledTimes(1)
    expect(renewal).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a null immediate token read gets at most one reacquisition and sends nothing", async () => {
    const { h, attempt } = await authenticated()
    const original = await acquire(h.runtime)
    const capability: AccessCredential = {
      identity: original.identity,
      isCurrent: () => true,
      readAccessToken: () => null,
      toJSON: () => "[SyntheticCapability]",
    }
    const acquisition = vi.fn(async (): Promise<CredentialResult> => ({
      kind: "credential",
      credential: capability,
    }))
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    expect(await list()).toEqual({ kind: "obsolete" })
    expect(acquisition).toHaveBeenCalledTimes(2)
    expect(wire.fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it("does not leave an await between access-token read and transport dispatch", async () => {
    const { h, attempt } = await authenticated()
    const original = await acquire(h.runtime)
    const trace: string[] = []
    const capability: AccessCredential = {
      identity: original.identity,
      isCurrent: () => original.isCurrent(),
      readAccessToken: () => {
        trace.push("read")
        void Promise.resolve().then(() => trace.push("microtask"))
        return original.readAccessToken()
      },
      toJSON: () => "[SyntheticCapability]",
    }
    const acquisition = vi.fn(async (): Promise<CredentialResult> => ({
      kind: "credential",
      credential: capability,
    }))
    const transport = vi.fn(async () => {
      trace.push("dispatch")
      return PAGE
    })
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
      list: transport,
    })
    expect((await list()).kind).toBe("page")
    expect(trace.slice(0, 3)).toEqual(["read", "dispatch", "microtask"])
    expect(transport).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })

  it.each(["obsolete", "recoverable", "terminal"] as const)(
    "contains credential result %s without protected dispatch",
    async (kind) => {
      const { h, attempt } = await authenticated()
      const acquisition = vi.fn(async (): Promise<CredentialResult> =>
        kind === "obsolete"
          ? { kind: "obsolete" }
          : authFailure(
              kind === "recoverable" ? "refresh-unavailable" : "refresh-rejected",
              kind === "recoverable" ? "retry-refresh" : "fresh-sign-in",
            ),
      )
      const list = createAuthenticatedStudentsAdapter({
        getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
      })
      expect(await list()).toEqual({
        kind:
          kind === "obsolete"
            ? "obsolete"
            : kind === "recoverable"
              ? "auth-recovery-required"
              : "auth-required",
      })
      expect(acquisition).toHaveBeenCalledTimes(1)
      expect(wire.fetch).not.toHaveBeenCalled()
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it("does not renew if configuration becomes unavailable while the initial GET is pending", async () => {
    const { attempt } = await authenticated()
    const response = controlledPromise<Response>()
    wire.enqueue(response.promise)
    const pending = listAuthenticatedStudents()
    await flush()
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    response.resolve(jsonResponse({}, 401))
    expect(await pending).toEqual({
      kind: "failure",
      error: { kind: "configuration", status: null },
    })
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("a failed shared refresh retires a delayed acquisition instead of starting a reacquisition flight", async () => {
    const { h, attempt } = await authenticated()
    const old = await acquire(h.runtime)
    const delayed = controlledPromise<CredentialResult>()
    const acquisition = vi.fn(() => delayed.promise)
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
    })
    const pending = list()
    const renewal = h.runtime.credentials.renewRejected(old.identity)
    attempt.renewals[0].resolve(authFailure("refresh-unavailable", "retry-refresh"))
    await renewal
    expect(await pending).toEqual({ kind: "auth-recovery-required" })
    delayed.resolve({ kind: "credential", credential: old })
    await flush()
    expect(acquisition).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).toHaveBeenCalledTimes(1)
    expect(wire.fetch).not.toHaveBeenCalled()
  })
})

describe("authenticated adapter resource and sanitized-result boundary", () => {
  it.each(["success", "failure", "cancel", "invalidation", "timeout"] as const)(
    "registers before acquisition and removes all operation listeners on %s",
    async (outcome) => {
      const { h, attempt } = await authenticated()
      const invalidations = new Set<() => void>()
      const states = new Set<() => void>()
      const subscribeInvalidation = h.runtime.subscribeInvalidation
      const subscribe = h.runtime.subscribe
      vi.spyOn(h.runtime, "subscribeInvalidation").mockImplementation((listener) => {
        invalidations.add(listener)
        const off = subscribeInvalidation(listener)
        return () => {
          invalidations.delete(listener)
          off()
        }
      })
      vi.spyOn(h.runtime, "subscribe").mockImplementation((listener) => {
        states.add(listener)
        const off = subscribe(listener)
        return () => {
          states.delete(listener)
          off()
        }
      })
      const controller = new AbortController()
      const add = vi.spyOn(controller.signal, "addEventListener")
      const remove = vi.spyOn(controller.signal, "removeEventListener")
      const destroy = vi.spyOn(h.runtime, "destroy")
      const acquisition = vi.fn(() => {
        expect(invalidations.size).toBe(1)
        expect(states.size).toBe(1)
        expect(add).toHaveBeenCalledTimes(1)
        return h.runtime.credentials.acquire()
      })
      const delayed = controlledPromise<ListStudentsResponse>()
      const transport = vi.fn<
        (token: string, options: ListStudentsOptions) => Promise<ListStudentsResponse>
      >(() => delayed.promise)
      const list = createAuthenticatedStudentsAdapter({
        getRuntime: () => wrapped(h.runtime, { acquire: acquisition }),
        list: transport,
      })
      const pending = list({ signal: controller.signal })
      await flush()
      if (outcome === "cancel") controller.abort()
      if (outcome === "invalidation") h.runtime.actions.logout()
      if (outcome === "timeout") await vi.advanceTimersByTimeAsync(10_000)
      if (outcome === "failure") delayed.reject(httpError(500))
      else delayed.resolve(PAGE)
      expect((await pending).kind).toBe(
        outcome === "success"
          ? "page"
          : outcome === "failure" || outcome === "timeout"
            ? "failure"
            : outcome === "cancel"
              ? "cancelled"
              : "obsolete",
      )
      expect(invalidations.size).toBe(0)
      expect(states.size).toBe(0)
      expect(remove).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(destroy).not.toHaveBeenCalled()
      expect(acquisition).toHaveBeenCalledTimes(1)
      expect(transport).toHaveBeenCalledTimes(1)
      expect(attempt.refresh).not.toHaveBeenCalled()
    },
  )

  it("unrelated reentrant retirement wins over expected self-forbidden invalidation", async () => {
    const { h, attempt } = await authenticated()
    const unsubscribe = h.runtime.subscribeInvalidation(() => {
      unsubscribe()
      h.runtime.actions.logout()
    })
    wire.reply({}, 403)
    expect(await listAuthenticatedStudents()).toEqual({ kind: "obsolete" })
    expect(h.runtime.getSnapshot().status).toBe("unauthenticated")
    expect(attempt.refresh).not.toHaveBeenCalled()
    expect(wire.fetch).toHaveBeenCalledTimes(1)
  })

  it("rejects a forged publication ticket", () => {
    const forged = { kind: "page", toJSON: () => "[GuardedStudentsPage]" } as GuardedStudentsPage
    expect(readStudentsPageForPublication(forged)).toBeNull()
  })

  it("returns only fixed structured failure fields, never a raw response/error/cause/credential", async () => {
    const { h, attempt } = await authenticated()
    const raw = new ApiError("http", "synthetic private message", { status: 500 })
    Object.assign(raw, {
      cause: { sdk: {}, accessToken: "synthetic-secret" },
      headers: { Authorization: "synthetic-secret" },
    })
    const transport = vi.fn(() => Promise.reject(raw))
    const list = createAuthenticatedStudentsAdapter({
      getRuntime: () => h.runtime,
      list: transport,
    })
    const result = await list()
    expect(result).toEqual({ kind: "failure", error: { kind: "http", status: 500 } })
    expect(Object.isFrozen(result)).toBe(true)
    if (result.kind === "failure") expect(Object.isFrozen(result.error)).toBe(true)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(attempt.refresh).not.toHaveBeenCalled()
  })
})
