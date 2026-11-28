import { StrictMode } from "react"
import { renderToString } from "react-dom/server"
import { hydrateRoot } from "react-dom/client"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { StudentListing } from "@/components/students/student-listing"
import type { StudentListingRow, StudentListingSnapshot } from "@/lib/students/listing-controller"
import type { AuthSnapshot } from "@/lib/auth/runtime-types"
import * as config from "@/lib/config"
import { configureTestCognito, installAuthGuards } from "@/test/auth-test-support"

const boundary = vi.hoisted(() => ({
  snapshot: { status: "idle", rows: [], hasMore: false } as StudentListingSnapshot,
  auth: { status: "authenticated", teacherHint: false } as AuthSnapshot,
  listeners: new Set<() => void>(),
  hook: vi.fn(),
  actions: {
    loadInitial: vi.fn(),
    loadMore: vi.fn(),
    retry: vi.fn(),
    restart: vi.fn(),
    retryRenewal: vi.fn(),
    cancel: vi.fn(),
  },
  logout: vi.fn(),
}))
vi.mock("@/hooks/use-student-listing", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => {
    boundary.listeners.add(listener)
    return () => {
      boundary.listeners.delete(listener)
    }
  }
  return {
    useStudentListing: () => {
      boundary.hook()
      return {
        snapshot: useSyncExternalStore(
          subscribe,
          () => boundary.snapshot,
          () => boundary.snapshot,
        ),
        actions: boundary.actions,
      }
    },
  }
})
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ snapshot: boundary.auth, actions: { logout: boundary.logout } }),
}))
vi.mock("@/lib/auth/auth-store", () => {
  throw new Error("UI must not import private runtime access")
})
vi.mock("@/lib/api/authenticated-students", () => {
  throw new Error("UI must not import publication tickets")
})
vi.mock("amazon-cognito-identity-js", () => {
  throw new Error("UI must not import the SDK")
})

const ROW: StudentListingRow = Object.freeze({
  rowKey: "row-1",
  studentId: "synthetic-private-id",
  fullName: "Synthetic Student",
  group: "SYN-01",
  createdAt: "2026-11-28T12:00:00.000Z",
})
let guards: ReturnType<typeof installAuthGuards>
function update(snapshot: StudentListingSnapshot) {
  act(() => {
    boundary.snapshot = snapshot
    for (const listener of boundary.listeners) listener()
  })
}
function ready(rows: readonly StudentListingRow[] = [ROW], hasMore = true) {
  boundary.snapshot = { status: "ready", rows, hasMore }
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}

beforeEach(() => {
  configureTestCognito()
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.test")
  guards = installAuthGuards()
  boundary.snapshot = { status: "idle", rows: [], hasMore: false }
  boundary.auth = { status: "authenticated", teacherHint: false }
  boundary.listeners.clear()
  boundary.hook.mockClear()
  boundary.logout.mockReset()
  for (const action of Object.values(boundary.actions)) action.mockReset()
})
afterEach(() => {
  cleanup()
  guards.finish()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe("listing UI neutral hydration and configuration", () => {
  it("renders a neutral server shell without calling hooks, checking config or showing controls", () => {
    ready()
    const configured = vi.spyOn(config, "isCognitoConfigured")
    const html = renderToString(<StudentListing />)
    expect(html).toContain("Preparing student listing…")
    for (const value of [ROW.fullName, ROW.group, ROW.studentId, "<button", "<table"])
      expect(html.includes(value)).toBe(false)
    expect(boundary.hook).not.toHaveBeenCalled()
    expect(configured).not.toHaveBeenCalled()
  })
  it("hydrates the same neutral shell without mismatch, then consumes the hook", async () => {
    const container = document.createElement("div")
    container.innerHTML = renderToString(<StudentListing />)
    document.body.append(container)
    ready()
    const errors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, <StudentListing />, {
          onRecoverableError: (error) => errors.push(error),
        })
      })
      expect(within(container).getByRole("table")).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      act(() => root?.unmount())
      container.remove()
    }
  })
  it.each(["cognito", "api"])(
    "fails safely without %s configuration and does not mount the listing owner",
    (kind) => {
      vi.stubEnv(kind === "api" ? "NEXT_PUBLIC_API_BASE_URL" : "NEXT_PUBLIC_COGNITO_CLIENT_ID", "")
      render(<StudentListing />)
      expect(screen.getByRole("heading", { name: "Listing Unavailable" })).toBeVisible()
      expect(screen.queryByRole("button")).not.toBeInTheDocument()
      expect(boundary.hook).not.toHaveBeenCalled()
      expect(document.body).not.toHaveTextContent("NEXT_PUBLIC")
    },
  )
  it("offers an explicit idle load only with usable authentication, never through an effect", () => {
    const view = render(<StudentListing />)
    expect(screen.getByRole("button", { name: "Load Students" })).toBeEnabled()
    view.rerender(<StudentListing />)
    expect(boundary.actions.loadInitial).not.toHaveBeenCalled()
    click("Load Students")
    expect(boundary.actions.loadInitial).toHaveBeenCalledTimes(1)
  })
  it("keeps idle controls neutral when authentication is not usable", () => {
    boundary.auth = { status: "unauthenticated" }
    render(<StudentListing />)
    expect(screen.getByRole("status")).toHaveTextContent("Preparing student listing…")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
  it("never invokes listing or renewal actions on Strict Mode mount, re-render or snapshot updates", () => {
    ready()
    const view = render(
      <StrictMode>
        <StudentListing />
      </StrictMode>,
    )
    view.rerender(
      <StrictMode>
        <StudentListing />
      </StrictMode>,
    )
    update({ status: "auth-recovery-required", rows: [], hasMore: false })
    for (const action of Object.values(boundary.actions)) expect(action).not.toHaveBeenCalled()
    expect(boundary.listeners.size).toBe(1)
    view.unmount()
    expect(boundary.listeners.size).toBe(0)
  })
})

describe("listing UI table and pagination", () => {
  it("renders only the documented visible fields with semantic caption and scoped headers", () => {
    ready()
    render(<StudentListing />)
    const table = screen.getByRole("table", {
      name: "Loaded student records. Registration times in UTC.",
    })
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Full name", "Group", "Registered"])
    for (const cell of within(table).getAllByRole("columnheader"))
      expect(cell).toHaveAttribute("scope", "col")
    expect(within(table).getAllByRole("cell")).toHaveLength(3)
    expect(screen.getByText(ROW.fullName)).toBeVisible()
    expect(screen.getByText(ROW.group)).toBeVisible()
    expect(document.querySelector("time")).toHaveAttribute("datetime", ROW.createdAt)
    expect(document.querySelector("time")?.textContent).toBe("28 Nov 2026, 12:00")
    expect(screen.queryByText(ROW.studentId)).not.toBeInTheDocument()
    expect(screen.getByText("1 records loaded · Not a total student count")).toBeVisible()
    expect(screen.getByRole("region", { name: "Student records" })).toHaveAttribute("tabindex", "0")
  })
  it("escapes hostile HTML-like names and groups as plain text", () => {
    const fullName = '<img src="x" onerror="syntheticAttack()">'
    const group = "<script>syntheticAttack()</script>"
    ready([{ ...ROW, fullName, group }])
    render(<StudentListing />)
    expect(screen.getByText(fullName)).toBeVisible()
    expect(screen.getByText(group)).toBeVisible()
    expect(document.querySelector("img,script")).toBeNull()
  })
  it("preserves long Unicode text without truncating or changing it", () => {
    const fullName = "Ім’я名🙂".repeat(50)
    const group = "Група学".repeat(20)
    ready([{ ...ROW, fullName, group }])
    render(<StudentListing />)
    expect(screen.getByText(fullName)).toBeVisible()
    expect(screen.getByText(group)).toBeVisible()
    expect(screen.getByText(fullName).parentElement?.className).toContain("overflow-wrap:anywhere")
  })
  it.each(["not-a-date", "", "999999999999999999999999999999"])(
    "handles malformed date %s without an exception or invalid datetime",
    (createdAt) => {
      ready([{ ...ROW, createdAt }])
      render(<StudentListing />)
      expect(screen.getByText("Date unavailable")).toBeVisible()
      expect(document.querySelector("time")).toBeNull()
    },
  )
  it("keeps repeated IDs and uses row-instance keys rather than array position", () => {
    const second = { ...ROW, rowKey: "row-2", fullName: "Second occurrence" }
    ready([ROW, second])
    render(<StudentListing />)
    const firstElement = screen.getByText(ROW.fullName).closest("tr")
    const secondElement = screen.getByText(second.fullName).closest("tr")
    update({ status: "ready", rows: [second, ROW], hasMore: true })
    expect(screen.getByText(ROW.fullName).closest("tr")).toBe(firstElement)
    expect(screen.getByText(second.fullName).closest("tr")).toBe(secondElement)
    expect(screen.getAllByRole("row")).toHaveLength(3)
  })
  it.each([true, false])("Load More follows hasMore %s and Refresh uses restart", (hasMore) => {
    ready([ROW], hasMore)
    render(<StudentListing />)
    if (hasMore) {
      click("Load More")
      expect(boundary.actions.loadMore).toHaveBeenCalledTimes(1)
    } else expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument()
    click("Refresh")
    expect(boundary.actions.restart).toHaveBeenCalledTimes(1)
  })
  it("preserves current rows during incremental loading, marks busy and disables duplicates", () => {
    boundary.snapshot = { status: "loading-more", rows: [ROW], hasMore: true }
    render(<StudentListing />)
    expect(screen.getByText(ROW.fullName)).toBeVisible()
    expect(screen.getByRole("region", { name: "Student records" })).toHaveAttribute(
      "aria-busy",
      "true",
    )
    expect(screen.getByRole("button", { name: "Loading More…" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled()
    click("Cancel Loading")
    expect(boundary.actions.cancel).toHaveBeenCalledTimes(1)
  })
  it.each(["empty", "empty-more"] as const)("distinguishes %s and its valid actions", (status) => {
    boundary.snapshot = { status, rows: [], hasMore: status === "empty-more" }
    render(<StudentListing />)
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(
      status === "empty" ? "No registered students were found" : "No records on this page",
    )
    if (status === "empty-more") {
      click("Load More")
      expect(boundary.actions.loadMore).toHaveBeenCalledTimes(1)
    } else expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument()
    click("Refresh")
    expect(boundary.actions.restart).toHaveBeenCalledTimes(1)
  })
})

describe("listing UI errors, suppression, recovery and logout", () => {
  it.each([
    ["network", null, true],
    ["timeout", null, true],
    ["http", 429, true],
    ["http", 503, true],
    ["configuration", null, false],
    ["validation", null, false],
    ["invalid-response", null, false],
    ["http", 400, false],
    ["aborted", null, false],
  ] as const)("uses fixed safe copy and valid actions for %s/%s", (kind, status, retryable) => {
    boundary.snapshot = {
      status: "error",
      error: { kind, status },
      retryable,
      rows: [ROW],
      hasMore: true,
    }
    render(<StudentListing />)
    expect(screen.getByText(ROW.fullName)).toBeVisible()
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
    expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument()
    if (retryable) {
      click("Retry")
      expect(boundary.actions.retry).toHaveBeenCalledTimes(1)
    } else expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
    click("Refresh")
    expect(boundary.actions.restart).toHaveBeenCalledTimes(1)
    expect(document.body).not.toHaveTextContent("Retry-After")
  })
  it.each([
    "idle",
    "unauthenticated",
    "loading-initial",
    "refreshing",
    "auth-recovery-required",
    "recovering",
    "auth-required",
    "forbidden",
  ] as const)("never renders supplied rows/count/pagination in suppressed %s", (status) => {
    // Deliberately hostile mock snapshot: presentation must fail closed even if rows were supplied.
    boundary.snapshot = { status, rows: [ROW], hasMore: true }
    render(<StudentListing />)
    expect(screen.queryByText(ROW.fullName)).not.toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.queryByText(/records loaded/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument()
  })
  it("shows initial loading with a cancellable action, not old records", () => {
    boundary.snapshot = { status: "loading-initial", rows: [], hasMore: false }
    render(<StudentListing />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading students…")
    click("Cancel Loading")
    expect(boundary.actions.cancel).toHaveBeenCalledTimes(1)
  })
  it.each(["unauthenticated", "auth-required"] as const)(
    "provides a fixed fresh-sign-in path for %s without renewal",
    (status) => {
      boundary.snapshot = { status, rows: [], hasMore: false }
      render(<StudentListing />)
      expect(screen.getByRole("link", { name: "Teacher Sign-In" })).toHaveAttribute(
        "href",
        "/login",
      )
      expect(screen.queryByRole("button", { name: "Retry Renewal" })).not.toBeInTheDocument()
    },
  )
  it("wires explicit recovery only to the controller renewal action", () => {
    boundary.snapshot = { status: "auth-recovery-required", rows: [], hasMore: false }
    render(<StudentListing />)
    click("Retry Renewal")
    expect(boundary.actions.retryRenewal).toHaveBeenCalledTimes(1)
    expect(boundary.actions.loadInitial).not.toHaveBeenCalled()
  })
  it.each(["refreshing", "recovering"] as const)(
    "shows %s progress without another listing/renewal control",
    (status) => {
      boundary.snapshot = { status, rows: [], hasMore: false }
      render(<StudentListing />)
      expect(screen.getByRole("status")).toHaveTextContent(/renewal|Renewing/)
      expect(screen.getAllByRole("button")).toHaveLength(1)
      expect(screen.getByRole("button", { name: "Sign Out" })).toBeEnabled()
    },
  )
  it("Access Denied requires immediate local logout before exposing effective sign-in", () => {
    boundary.auth = { status: "forbidden" }
    boundary.snapshot = { status: "forbidden", rows: [], hasMore: false }
    render(<StudentListing />)
    expect(screen.getByRole("heading", { name: "Access Denied" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "Teacher Sign-In" })).not.toBeInTheDocument()
    boundary.logout.mockImplementation(() => {
      boundary.auth = { status: "unauthenticated" }
      update({ status: "unauthenticated", rows: [], hasMore: false })
    })
    click("Sign Out")
    expect(boundary.logout).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("link", { name: "Teacher Sign-In" })).toHaveAttribute("href", "/login")
    expect(boundary.actions.retryRenewal).not.toHaveBeenCalled()
  })
  it("moves lost control focus to the panel heading when protected content disappears", () => {
    ready()
    render(<StudentListing />)
    screen.getByRole("button", { name: "Load More" }).focus()
    update({ status: "forbidden", rows: [], hasMore: false })
    expect(screen.getByRole("heading", { name: "Access Denied" })).toHaveFocus()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })
})
