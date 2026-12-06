import { StrictMode } from "react"
import { renderToString } from "react-dom/server"
import { hydrateRoot } from "react-dom/client"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LoginFlow } from "@/components/auth/login-flow"
import { AUTH_NAVIGATION_EVENT } from "@/components/auth/auth-form"
import type { AuthActionResult, AuthSnapshot } from "@/lib/auth/runtime-types"
import type { RequiredAttributeDescriptor } from "@/lib/auth/types"
import * as config from "@/lib/config"
import {
  configureTestCognito,
  deferred,
  installAuthGuards,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
} from "@/test/auth-test-support"

const boundary = vi.hoisted(() => ({
  snapshot: { status: "unauthenticated" } as AuthSnapshot,
  listeners: new Set<() => void>(),
  actions: {
    signIn: vi.fn(),
    completeNewPassword: vi.fn(),
    cancelChallenge: vi.fn(),
    retryRefresh: vi.fn(),
    logout: vi.fn(),
  },
}))

vi.mock("@/hooks/use-auth", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => {
    boundary.listeners.add(listener)
    return () => {
      boundary.listeners.delete(listener)
    }
  }
  return {
    useAuth: () => ({
      snapshot: useSyncExternalStore(
        subscribe,
        () => boundary.snapshot,
        () => boundary.snapshot,
      ),
      actions: boundary.actions,
    }),
  }
})
vi.mock("@/lib/auth/auth-store", () => {
  throw new Error("UI must use the public hook, not the internal store")
})
vi.mock("amazon-cognito-identity-js", () => {
  throw new Error("UI must not import the SDK")
})

let guards: ReturnType<typeof installAuthGuards>
const completed: AuthActionResult = { kind: "completed" }
const attrs: readonly RequiredAttributeDescriptor[] = [
  { name: "email", label: "Email", inputType: "email" },
  { name: "name", label: "Full name", inputType: "text" },
  { name: "given_name", label: "Given name", inputType: "text" },
  { name: "family_name", label: "Family name", inputType: "text" },
  { name: "phone_number", label: "Phone number", inputType: "tel" },
]

function publish(snapshot: AuthSnapshot) {
  boundary.snapshot = snapshot
  for (const listener of boundary.listeners) listener()
}
function update(snapshot: AuthSnapshot) {
  act(() => publish(snapshot))
}
function fillSignIn() {
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: `  ${SYNTHETIC_EMAIL}  ` },
  })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: SYNTHETIC_PASSWORD } })
}
function submitSignIn() {
  fireEvent.submit(screen.getByRole("form", { name: "Sign In" }))
}
function challenge(
  requiredAttributes: readonly RequiredAttributeDescriptor[] = [],
  pending = false,
): AuthSnapshot {
  return { status: "new-password-required", requiredAttributes, pending }
}
function fillReplacement(password = SYNTHETIC_PASSWORD, confirmation = password) {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } })
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: confirmation },
  })
}
function submitChallenge() {
  fireEvent.submit(screen.getByRole("form", { name: "Set a New Password" }))
}

beforeEach(() => {
  configureTestCognito()
  guards = installAuthGuards()
  boundary.snapshot = { status: "unauthenticated" }
  boundary.listeners.clear()
  for (const action of Object.values(boundary.actions)) action.mockReset()
  boundary.actions.signIn.mockResolvedValue(completed)
  boundary.actions.completeNewPassword.mockResolvedValue(completed)
  boundary.actions.retryRefresh.mockResolvedValue(completed)
  boundary.actions.logout.mockImplementation(() => publish({ status: "unauthenticated" }))
  boundary.actions.cancelChallenge.mockImplementation(() => publish({ status: "unauthenticated" }))
})

afterEach(() => {
  cleanup()
  guards.finish()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe("login hydration and configuration", () => {
  it("renders no credential form in server HTML and does not validate configuration or call the hook", () => {
    const configured = vi.spyOn(config, "isCognitoConfigured")
    const html = renderToString(<LoginFlow />)
    expect(html).toContain("Preparing sign-in…")
    expect(html.includes("<form")).toBe(false)
    expect(html.includes("<input")).toBe(false)
    expect(configured).not.toHaveBeenCalled()
    expect(boundary.listeners.size).toBe(0)
  })
  it("hydrates the neutral shell without mismatch, then enables the browser form", async () => {
    const container = document.createElement("div")
    container.innerHTML = renderToString(<LoginFlow />)
    document.body.appendChild(container)
    const errors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, <LoginFlow />, {
          onRecoverableError: (error) => errors.push(error),
        })
      })
      expect(screen.getByLabelText("Password")).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      act(() => root?.unmount())
      container.remove()
    }
  })
  it.each(["missing", "malformed", "mismatched-region"])(
    "shows a safe unavailable state for %s Cognito configuration without authentication",
    (kind) => {
      vi.stubEnv(
        "NEXT_PUBLIC_COGNITO_CLIENT_ID",
        kind === "missing" ? "" : kind === "malformed" ? "not a client" : "syntheticClient123",
      )
      if (kind === "mismatched-region") vi.stubEnv("NEXT_PUBLIC_COGNITO_REGION", "eu-west-1")
      render(<LoginFlow />)
      expect(screen.getByRole("heading", { name: "Sign-In Unavailable" })).toBeVisible()
      expect(screen.queryByRole("form")).not.toBeInTheDocument()
      expect(boundary.listeners.size).toBe(0)
      expect(boundary.actions.signIn).not.toHaveBeenCalled()
      expect(document.body.textContent?.includes("NEXT_PUBLIC")).toBe(false)
    },
  )
  it("keeps Cognito independent of missing or malformed API configuration", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "not an API URL")
    render(<LoginFlow />)
    expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled()
  })
})

describe("teacher sign-in", () => {
  it("starts with accessible, empty password-manager-friendly inputs and no automatic action", () => {
    render(<LoginFlow />)
    expect(screen.getByLabelText("Email address")).toHaveAttribute("autocomplete", "username")
    expect(screen.getByLabelText("Email address")).toHaveAttribute("type", "email")
    expect(screen.getByLabelText("Email address")).toHaveAttribute("spellcheck", "false")
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password")
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password")
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(boundary.actions.signIn).not.toHaveBeenCalled()
    expect(boundary.actions.retryRefresh).not.toHaveBeenCalled()
    expect(
      screen.queryByText(/remember me|forgot password|create account/i),
    ).not.toBeInTheDocument()
  })
  it("validates required fields, associates errors and focuses the first invalid input", () => {
    render(<LoginFlow />)
    submitSignIn()
    expect(screen.getByLabelText("Email address")).toHaveFocus()
    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Email address")).toHaveAttribute(
      "aria-describedby",
      "login-email-error",
    )
    expect(screen.getByText("Enter your password.")).toBeVisible()
    expect(boundary.actions.signIn).not.toHaveBeenCalled()
  })
  it("does not impose an extra email regex and preserves the exact password while clearing it synchronously", () => {
    render(<LoginFlow />)
    fillSignIn()
    const password = screen.getByLabelText("Password")
    submitSignIn()
    expect(boundary.actions.signIn).toHaveBeenCalledTimes(1)
    const args = boundary.actions.signIn.mock.calls[0]
    expect(args[0] === SYNTHETIC_EMAIL).toBe(true)
    expect(args[1] === SYNTHETIC_PASSWORD).toBe(true)
    expect(args.length).toBe(2)
    expect(password).toHaveValue("")
    expect(screen.getByRole("heading", { name: "Sign In" })).toBeVisible()
    expect(screen.queryByText("Signed In")).not.toBeInTheDocument()
  })
  it("allows password pasting without suppressing the native paste event", () => {
    render(<LoginFlow />)
    const event = new Event("paste", { bubbles: true, cancelable: true })
    screen.getByLabelText("Password").dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
  it("does not reject an email solely because its domain has no dot", () => {
    render(<LoginFlow />)
    fillSignIn()
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "teacher@school" },
    })
    submitSignIn()
    expect(boundary.actions.signIn).toHaveBeenCalledTimes(1)
  })
  it("rejects same-tick duplicate sign-in submissions before snapshot delivery", () => {
    boundary.actions.signIn.mockReturnValue(deferred<AuthActionResult>().promise)
    render(<LoginFlow />)
    fillSignIn()
    const form = screen.getByRole("form", { name: "Sign In" })
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    })
    expect(boundary.actions.signIn).toHaveBeenCalledTimes(1)
  })
  it("reflects runtime pending state and allows immediate cancellation via local logout", () => {
    render(<LoginFlow />)
    fillSignIn()
    const oldPassword = screen.getByLabelText("Password")
    update({ status: "signing-in" })
    expect(oldPassword).toHaveValue("")
    expect(screen.getByRole("button", { name: "Signing In…" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Sign-In" }))
    expect(boundary.actions.logout).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText("Password")).toHaveValue("")
  })
  it("shows safe runtime authentication failure without restoring a password or retrying", () => {
    render(<LoginFlow />)
    fillSignIn()
    update({ status: "signing-in" })
    update({
      status: "recoverable-failure",
      error: {
        code: "authentication-failed",
        message: "Sign-in could not be completed.",
        recovery: "fresh-sign-in",
      },
    })
    expect(screen.getByText("Sign-in could not be completed.")).toBeVisible()
    expect(screen.getByText("Sign-in could not be completed.")).toHaveFocus()
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(boundary.actions.signIn).not.toHaveBeenCalled()
  })
  it.each([true, false])(
    "renders neutral signed-in confirmation for teacherHint %s without claiming authorization",
    (teacherHint) => {
      boundary.snapshot = { status: "authenticated", teacherHint }
      render(<LoginFlow />)
      expect(screen.getByRole("heading", { name: "Signed In" })).toBeVisible()
      expect(screen.getByRole("link", { name: "View Students" })).toHaveAttribute(
        "href",
        "/admin/students",
      )
      expect(screen.getByRole("link", { name: "Back to playground" })).toHaveAttribute("href", "/")
      expect(document.body.textContent?.includes(SYNTHETIC_EMAIL)).toBe(false)
      expect(
        screen.queryByText(/authorized teacher|teacher verified|access denied/i),
      ).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }))
      expect(screen.getByLabelText("Password")).toHaveValue("")
    },
  )
})

describe("new-password-required", () => {
  it("uses the snapshot rather than a completed action to transition and focuses the challenge heading", async () => {
    render(<LoginFlow />)
    fillSignIn()
    const request = deferred<AuthActionResult>()
    boundary.actions.signIn.mockReturnValue(request.promise)
    submitSignIn()
    update(challenge())
    await act(async () => {
      request.resolve(completed)
    })
    expect(screen.getByRole("heading", { name: "Set a New Password" })).toHaveFocus()
    expect(screen.queryByText("Signed In")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument()
  })
  it("renders no extra attributes when none are missing", () => {
    boundary.snapshot = challenge()
    render(<LoginFlow />)
    expect(document.querySelectorAll("input")).toHaveLength(2)
    expect(screen.getByLabelText("New password")).toHaveAttribute("autocomplete", "new-password")
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute(
      "autocomplete",
      "new-password",
    )
  })
  it("renders exactly the supplied normalized dynamic attributes with appropriate semantics", () => {
    boundary.snapshot = challenge(attrs)
    render(<LoginFlow />)
    expect(document.querySelectorAll("input")).toHaveLength(7)
    for (const attr of attrs) {
      expect(screen.getByLabelText(attr.label)).toHaveAttribute("name", attr.name)
      expect(screen.getByLabelText(attr.label)).toHaveAttribute("type", attr.inputType)
    }
    expect(screen.getByLabelText("Given name")).toHaveAttribute("autocomplete", "given-name")
    expect(screen.getByLabelText("Family name")).toHaveAttribute("autocomplete", "family-name")
    expect(screen.getByLabelText("Phone number")).toHaveAttribute("autocomplete", "tel")
  })
  it("validates missing replacement passwords without calling the runtime", () => {
    boundary.snapshot = challenge()
    render(<LoginFlow />)
    submitChallenge()
    expect(screen.getByLabelText("New password")).toHaveFocus()
    expect(screen.getByText("Confirm your new password.")).toBeVisible()
    expect(boundary.actions.completeNewPassword).not.toHaveBeenCalled()
  })
  it("checks exact password confirmation, including surrounding whitespace", () => {
    boundary.snapshot = challenge()
    render(<LoginFlow />)
    fillReplacement(SYNTHETIC_PASSWORD, SYNTHETIC_PASSWORD.trim())
    submitChallenge()
    expect(screen.getByLabelText("Confirm new password")).toHaveFocus()
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("aria-invalid", "true")
    expect(boundary.actions.completeNewPassword).not.toHaveBeenCalled()
  })
  it("validates required attributes without adding unsupported password complexity rules", () => {
    boundary.snapshot = challenge([attrs[1]])
    render(<LoginFlow />)
    fillReplacement("x")
    submitChallenge()
    expect(screen.getByLabelText("Full name")).toHaveFocus()
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Synthetic Name" } })
    submitChallenge()
    expect(boundary.actions.completeNewPassword).toHaveBeenCalledTimes(1)
  })
  it("submits exactly requested normalized names, preserves passwords and clears both password fields immediately", () => {
    boundary.snapshot = challenge(attrs)
    render(<LoginFlow />)
    fillReplacement()
    for (const attr of attrs)
      fireEvent.change(screen.getByLabelText(attr.label), {
        target: { value: attr.name === "email" ? SYNTHETIC_EMAIL : `synthetic-${attr.name}` },
      })
    submitChallenge()
    const [password, payload] = boundary.actions.completeNewPassword.mock.calls[0]
    expect(password === SYNTHETIC_PASSWORD).toBe(true)
    expect(payload.map((input: { name: string }) => input.name)).toEqual(
      attrs.map((attr) => attr.name),
    )
    expect(
      payload.every(
        (input: { name: string; value: string }) =>
          input.value === (input.name === "email" ? SYNTHETIC_EMAIL : `synthetic-${input.name}`),
      ),
    ).toBe(true)
    expect(screen.getByLabelText("New password")).toHaveValue("")
    expect(screen.getByLabelText("Confirm new password")).toHaveValue("")
  })
  it("guards duplicate challenge submission synchronously and while runtime pending", () => {
    boundary.snapshot = challenge()
    boundary.actions.completeNewPassword.mockReturnValue(deferred<AuthActionResult>().promise)
    render(<LoginFlow />)
    fillReplacement()
    const form = screen.getByRole("form", { name: "Set a New Password" })
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    })
    expect(boundary.actions.completeNewPassword).toHaveBeenCalledTimes(1)
    update(challenge([], true))
    expect(screen.getByRole("button", { name: "Updating Password…" })).toBeDisabled()
    expect(screen.getByRole("form")).toHaveAttribute("aria-busy", "true")
    submitChallenge()
    expect(boundary.actions.completeNewPassword).toHaveBeenCalledTimes(1)
  })
  it("cancels the original challenge and clears detached passwords and attributes", () => {
    boundary.snapshot = challenge([attrs[1]])
    render(<LoginFlow />)
    fillReplacement()
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Synthetic Name" } })
    const inputs = Array.from(document.querySelectorAll("input"))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(boundary.actions.cancelChallenge).toHaveBeenCalledTimes(1)
    expect(inputs.every((input) => input.value === "")).toBe(true)
    expect(screen.getByLabelText("Password")).toHaveValue("")
  })
  it("allows correction after a local retry-challenge failure without recreating the challenge", () => {
    boundary.snapshot = challenge([attrs[1]])
    render(<LoginFlow />)
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Synthetic Name" } })
    update({
      status: "new-password-required",
      requiredAttributes: [attrs[1]],
      pending: false,
      error: {
        code: "invalid-challenge",
        message: "The password challenge could not be completed.",
        recovery: "retry-challenge",
      },
    })
    expect(screen.getByLabelText("Full name")).toHaveValue("Synthetic Name")
    expect(screen.getByText("The password challenge could not be completed.")).toHaveFocus()
    fillReplacement()
    submitChallenge()
    expect(boundary.actions.completeNewPassword).toHaveBeenCalledTimes(1)
  })
  it.each(["session-ended", "challenge-expired", "operation-timeout"] as const)(
    "leaves and clears the challenge after %s and requires fresh sign-in",
    (reason) => {
      boundary.snapshot = challenge([attrs[1]])
      render(<LoginFlow />)
      fillReplacement()
      const input = screen.getByLabelText("New password")
      update({ status: "expired", reason, recovery: "fresh-sign-in" })
      expect(input).toHaveValue("")
      expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
      expect(screen.getByLabelText("Password")).toHaveValue("")
      expect(screen.getByText("Your local session has ended. Sign in again.")).toBeVisible()
      expect(boundary.actions.retryRefresh).not.toHaveBeenCalled()
    },
  )
})

describe("session recovery", () => {
  it("keeps immediate logout available during refreshing without another refresh action", () => {
    boundary.snapshot = { status: "refreshing", teacherHint: false }
    render(<LoginFlow />)
    expect(screen.getByRole("button", { name: "Renewing Session…" })).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Retry Renewal" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }))
    expect(boundary.actions.logout).toHaveBeenCalledTimes(1)
  })
  it.each(["recoverable-failure", "expired"] as const)(
    "offers only an explicit eligible retry for %s",
    (status) => {
      boundary.snapshot =
        status === "expired"
          ? { status, reason: "access-expired", recovery: "retry-refresh" }
          : {
              status,
              error: {
                code: "refresh-unavailable",
                message: "The session could not be renewed. Try again.",
                recovery: "retry-refresh",
              },
            }
      boundary.actions.retryRefresh.mockReturnValue(deferred<AuthActionResult>().promise)
      render(<LoginFlow />)
      expect(
        screen.getByText(
          "Your session stays in this browser tab. If it expires, you may need to renew it or sign in again. Signing out or reloading clears it.",
        ),
      ).toBeVisible()
      const statusRegion = screen.getByRole("status")
      expect(statusRegion).toHaveTextContent(
        status === "expired"
          ? "Your session has expired. Try renewing it to continue."
          : "The session could not be renewed. Try again.",
      )
      expect(statusRegion).toHaveTextContent("You can also sign out and sign in again.")
      expect(screen.getByRole("button", { name: "Sign Out" })).toBeEnabled()
      expect(boundary.actions.retryRefresh).not.toHaveBeenCalled()
      const button = screen.getByRole("button", { name: "Retry Renewal" })
      fireEvent.click(button)
      fireEvent.click(button)
      expect(boundary.actions.retryRefresh).toHaveBeenCalledTimes(1)
      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
    },
  )
  it.each(["wait", "none"] as const)(
    "does not offer refresh or a fresh sign-in form for recovery %s",
    (recovery) => {
      boundary.snapshot = {
        status: "recoverable-failure",
        error: { code: "authentication-unavailable", message: "Sign-in is unavailable.", recovery },
      }
      render(<LoginFlow />)
      expect(screen.queryByRole("button", { name: "Retry Renewal" })).not.toBeInTheDocument()
      expect(screen.queryByRole("form")).not.toBeInTheDocument()
    },
  )
  it("renders generic forbidden state only from the runtime and offers logout", () => {
    boundary.snapshot = { status: "forbidden" }
    render(<LoginFlow />)
    expect(screen.getByRole("heading", { name: "Access Denied" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Retry Renewal" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }))
    expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled()
    expect(screen.queryByText(/Your session has expired/)).not.toBeInTheDocument()
  })
})

describe("sensitive input and UI action lifecycle", () => {
  it.each(["pagehide", "persisted-pageshow"])(
    "clears an unsubmitted form on %s even if anonymous runtime state did not change",
    (event) => {
      render(<LoginFlow />)
      fillSignIn()
      act(() => {
        window.dispatchEvent(
          event === "pagehide"
            ? new Event("pagehide")
            : new PageTransitionEvent("pageshow", { persisted: true }),
        )
      })
      expect(screen.getByLabelText("Password")).toHaveValue("")
      expect(screen.getByLabelText("Email address")).toHaveValue("")
      expect(boundary.actions.logout).not.toHaveBeenCalled()
    },
  )
  it("does not clear on ordinary visibility changes or nonpersisted pageshow", () => {
    render(<LoginFlow />)
    fillSignIn()
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }))
    })
    expect(
      (screen.getByLabelText("Password") as HTMLInputElement).value === SYNTHETIC_PASSWORD,
    ).toBe(true)
  })
  it("clears detached DOM values on unmount without logging out the runtime", () => {
    const view = render(<LoginFlow />)
    fillSignIn()
    const inputs = Array.from(document.querySelectorAll("input"))
    view.unmount()
    expect(inputs.every((input) => input.value === "")).toBe(true)
    expect(boundary.actions.logout).not.toHaveBeenCalled()
    expect(boundary.listeners.size).toBe(0)
  })
  it("ignores an obsolete sign-in completion after cancellation and a newer form submission", async () => {
    const first = deferred<AuthActionResult>()
    boundary.actions.signIn.mockReturnValueOnce(first.promise)
    render(<LoginFlow />)
    fillSignIn()
    submitSignIn()
    update({ status: "signing-in" })
    fireEvent.click(screen.getByRole("button", { name: "Cancel Sign-In" }))
    fillSignIn()
    await act(async () => {
      first.resolve({
        kind: "failure",
        error: {
          code: "authentication-failed",
          message: "Obsolete safe error",
          recovery: "fresh-sign-in",
        },
      })
    })
    expect(screen.queryByText("Obsolete safe error")).not.toBeInTheDocument()
    expect(
      (screen.getByLabelText("Password") as HTMLInputElement).value === SYNTHETIC_PASSWORD,
    ).toBe(true)
    submitSignIn()
    expect(boundary.actions.signIn).toHaveBeenCalledTimes(2)
  })
  it("does not reopen a cancelled challenge when its action completes late", async () => {
    boundary.snapshot = challenge()
    const request = deferred<AuthActionResult>()
    boundary.actions.completeNewPassword.mockReturnValue(request.promise)
    render(<LoginFlow />)
    fillReplacement()
    submitChallenge()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await act(async () => {
      request.resolve(completed)
    })
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Password")).toHaveValue("")
  })
  it("contains unexpected promise rejection without showing a raw error", async () => {
    boundary.actions.signIn.mockRejectedValueOnce(new Error("synthetic-private-detail"))
    render(<LoginFlow />)
    fillSignIn()
    await act(async () => {
      submitSignIn()
    })
    expect(screen.getByText("Sign-in could not be completed. Try signing in again.")).toBeVisible()
    expect(document.body.textContent?.includes("synthetic-private-detail")).toBe(false)
  })
  it("contains a rejection after unmount without a stale UI update", async () => {
    let reject!: (error: Error) => void
    boundary.actions.signIn.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail
      }),
    )
    const view = render(<LoginFlow />)
    fillSignIn()
    submitSignIn()
    view.unmount()
    await act(async () => {
      reject(new Error("Synthetic obsolete rejection"))
    })
    render(<LoginFlow />)
    expect(
      screen.queryByText("Sign-in could not be completed. Try signing in again."),
    ).not.toBeInTheDocument()
  })
  it("warns before discarding typed values through client navigation", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    render(
      <>
        <a href="/register">Back</a>
        <LoginFlow />
      </>,
    )
    fillSignIn()
    const navigation = new Event(AUTH_NAVIGATION_EVENT, { cancelable: true })
    window.dispatchEvent(navigation)
    expect(navigation.defaultPrevented).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(
      (screen.getByLabelText("Password") as HTMLInputElement).value === SYNTHETIC_PASSWORD,
    ).toBe(true)

    const unload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
  })
  it("leaves full-document links to the native warning, with no application prompt", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
    render(
      <>
        <a href="/register">Back</a>
        <LoginFlow />
      </>,
    )
    fillSignIn()
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
    const link = screen.getByRole("link", { name: "Back" })
    // Avoid jsdom's unimplemented document navigation after our capture listener.
    link.addEventListener("click", (event) => event.preventDefault(), { once: true })
    link.dispatchEvent(click)
    expect(confirm).not.toHaveBeenCalled()

    const confirmedUnload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(confirmedUnload)
    expect(confirmedUnload.defaultPrevented).toBe(true)

    const laterUnload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(laterUnload)
    expect(laterUnload.defaultPrevented).toBe(true)
  })
  it("does not suppress future native warnings after an accepted or cancelled SPA departure", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValueOnce(false)
    render(<LoginFlow />)
    fillSignIn()
    const accepted = new Event(AUTH_NAVIGATION_EVENT, { cancelable: true })
    window.dispatchEvent(accepted)
    expect(accepted.defaultPrevented).toBe(false)
    const cancelled = new Event(AUTH_NAVIGATION_EVENT, { cancelable: true })
    window.dispatchEvent(cancelled)
    expect(cancelled.defaultPrevented).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    const unload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    expect(
      (screen.getByLabelText("Password") as HTMLInputElement).value === SYNTHETIC_PASSWORD,
    ).toBe(true)
  })
  it("cleans up Strict Mode form lifecycle listeners without duplicate active subscriptions", () => {
    const add = vi.spyOn(window, "addEventListener")
    const remove = vi.spyOn(window, "removeEventListener")
    const view = render(
      <StrictMode>
        <LoginFlow />
      </StrictMode>,
    )
    expect(boundary.listeners.size).toBe(1)
    for (const event of ["pagehide", "pageshow", "beforeunload"])
      expect(
        add.mock.calls.filter(([name]) => name === event).length -
          remove.mock.calls.filter(([name]) => name === event).length,
      ).toBe(1)
    view.unmount()
    expect(boundary.listeners.size).toBe(0)
    for (const event of ["pagehide", "pageshow", "beforeunload"])
      expect(add.mock.calls.filter(([name]) => name === event).length).toBe(
        remove.mock.calls.filter(([name]) => name === event).length,
      )
  })
})
