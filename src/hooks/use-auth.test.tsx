import { StrictMode } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAuth } from "@/hooks/use-auth"
import { createCognitoAttempt } from "@/lib/auth/cognito-adapter"
import { authActions, getAuthServerSnapshot, getBrowserAuthRuntime } from "@/lib/auth/auth-store"
import { controlledAttempts, ControlledSession } from "@/test/auth-runtime-support"
import { installAuthGuards, SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD } from "@/test/auth-test-support"

vi.mock("@/lib/auth/cognito-adapter", () => ({ createCognitoAttempt: vi.fn() }))

let adapters: ReturnType<typeof controlledAttempts>
let guards: ReturnType<typeof installAuthGuards>

beforeEach(() => {
  guards = installAuthGuards()
  adapters = controlledAttempts()
  vi.mocked(createCognitoAttempt).mockImplementation(adapters.createAttempt)
})

afterEach(() => {
  cleanup()
  getBrowserAuthRuntime()?.actions.logout()
  guards.finish()
  vi.restoreAllMocks()
})

afterAll(() => {
  getBrowserAuthRuntime()?.destroy()
})

async function signIn() {
  const pending = authActions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
  const attempt = adapters.attempts.at(-1)!
  attempt.signInResult.resolve({
    kind: "authenticated",
    session: attempt.own(
      new ControlledSession({
        accessExpiresAt: Math.floor(Date.now() / 1000) + 900,
        clockDrift: 0,
        teacherHint: true,
      }),
    ),
  })
  await pending
  return attempt
}

describe("useAuth", () => {
  it("shares the singleton under Strict Mode without duplicate lifecycle listeners or SDK operations", async () => {
    const add = vi.spyOn(window, "addEventListener")
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    )
    const first = renderHook(() => useAuth(), { wrapper })
    const runtime = getBrowserAuthRuntime()
    const second = renderHook(() => useAuth(), { wrapper })
    expect(getBrowserAuthRuntime()).toBe(runtime)
    expect(first.result.current.snapshot).toBe(second.result.current.snapshot)
    expect(adapters.createAttempt).not.toHaveBeenCalled()
    for (const event of ["pagehide", "pageshow"])
      expect(add.mock.calls.filter(([name]) => name === event).length).toBeLessThanOrEqual(1)
    await act(async () => {
      await signIn()
    })
    expect(first.result.current.snapshot.status).toBe("authenticated")
    expect(first.result.current.snapshot).toBe(second.result.current.snapshot)
    expect(adapters.createAttempt).toHaveBeenCalledTimes(1)
    first.unmount()
    second.unmount()
    expect(adapters.attempts[0].dispose).not.toHaveBeenCalled()
  })

  it("keeps snapshot, actions and hook-result references stable until a real state change", async () => {
    const { result, rerender } = renderHook(() => useAuth())
    const before = result.current
    rerender()
    expect(result.current).toBe(before)
    act(() => {
      result.current.actions.logout()
    })
    expect(result.current).toBe(before)
    await act(async () => {
      await signIn()
    })
    expect(result.current).not.toBe(before)
    expect(result.current.actions).toBe(before.actions)
    const authenticated = result.current
    rerender()
    expect(result.current).toBe(authenticated)
  })

  it("unsubscribes on unmount without ending the session and restores it on a client remount", async () => {
    let renders = 0
    const first = renderHook(() => {
      renders++
      return useAuth()
    })
    await act(async () => {
      await signIn()
    })
    const snapshot = first.result.current.snapshot
    const count = renders
    first.unmount()
    window.history.replaceState(null, "", "/register")
    window.dispatchEvent(new PopStateEvent("popstate"))
    document.dispatchEvent(new Event("visibilitychange"))
    expect(renders).toBe(count)
    const second = renderHook(() => useAuth())
    expect(second.result.current.snapshot).toBe(snapshot)
    expect(adapters.attempts[0].dispose).not.toHaveBeenCalled()
    second.unmount()
    window.history.replaceState(null, "", "/")
  })

  it("returns only sanitized state and UI actions, never credentials or internal identities", async () => {
    const { result } = renderHook(() => useAuth())
    await act(async () => {
      await signIn()
    })
    expect(Object.keys(result.current).sort()).toEqual(["actions", "snapshot"])
    expect(Object.keys(result.current.actions).sort()).toEqual([
      "cancelChallenge",
      "completeNewPassword",
      "logout",
      "retryRefresh",
      "signIn",
    ])
    expect(Object.keys(result.current.snapshot).sort()).toEqual(["status", "teacherHint"])
    const serialized = JSON.stringify(result.current)
    for (const privateValue of [
      SYNTHETIC_EMAIL,
      SYNTHETIC_PASSWORD,
      "synthetic-runtime-access",
      "credential",
      "session",
      "revision",
      "generation",
      "username",
    ])
      expect(serialized.includes(privateValue)).toBe(false)
    expect(Object.isFrozen(result.current.snapshot)).toBe(true)
    expect(Object.isFrozen(result.current.actions)).toBe(true)
  })

  it("copies only required-attribute descriptors into the public challenge snapshot", async () => {
    const { result } = renderHook(() => useAuth())
    await act(async () => {
      const pending = result.current.actions.signIn(SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD)
      const outcome = {
        kind: "new-password-required" as const,
        requiredAttributes: [
          {
            name: "name" as const,
            label: "Full name",
            inputType: "text" as const,
            existingValue: "synthetic-private-attribute",
          },
        ],
        challengeId: "synthetic-private-challenge",
      }
      adapters.attempts[0].signInResult.resolve(outcome)
      await pending
    })
    expect(result.current.snapshot).toEqual({
      status: "new-password-required",
      requiredAttributes: [{ name: "name", label: "Full name", inputType: "text" }],
      pending: false,
    })
    const snapshot = result.current.snapshot
    if (snapshot.status !== "new-password-required") throw new Error("Expected sanitized challenge")
    expect(Object.isFrozen(snapshot.requiredAttributes)).toBe(true)
    expect(Object.isFrozen(snapshot.requiredAttributes[0])).toBe(true)
    expect(JSON.stringify(result.current).includes("synthetic-private")).toBe(false)
  })

  it("renders an unauthenticated server snapshot even if a browser session already exists", async () => {
    await signIn()
    function Probe() {
      return <span>{useAuth().snapshot.status}</span>
    }
    expect(renderToString(<Probe />)).toBe("<span>unauthenticated</span>")
    expect(getAuthServerSnapshot()).toEqual({ status: "unauthenticated" })
    expect(getBrowserAuthRuntime()?.getSnapshot().status).toBe("authenticated")
  })

  it("hydrates from the deterministic server snapshot, then publishes client state without mismatch", async () => {
    await signIn()
    const renders: string[] = []
    function Probe() {
      const { snapshot } = useAuth()
      renders.push(snapshot.status)
      return <span>{snapshot.status}</span>
    }
    const container = document.createElement("div")
    container.innerHTML = renderToString(<Probe />)
    expect(container.textContent).toBe("unauthenticated")
    document.body.appendChild(container)
    renders.length = 0
    const errors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, <Probe />, {
          onRecoverableError: (error) => errors.push(error),
        })
      })
      expect(renders[0]).toBe("unauthenticated")
      expect(container.textContent).toBe("authenticated")
      expect(errors).toEqual([])
    } finally {
      act(() => {
        root?.unmount()
      })
      container.remove()
    }
    expect(adapters.attempts[0].dispose).not.toHaveBeenCalled()
  })

  it("publishes local logout synchronously and does not let an unmounted hook restore it", async () => {
    const { result, unmount } = renderHook(() => useAuth())
    await act(async () => {
      await signIn()
    })
    act(() => {
      result.current.actions.logout()
    })
    expect(result.current.snapshot.status).toBe("unauthenticated")
    unmount()
    const remount = renderHook(() => useAuth())
    expect(remount.result.current.snapshot.status).toBe("unauthenticated")
    expect(adapters.attempts[0].dispose).toHaveBeenCalledTimes(1)
  })
})
