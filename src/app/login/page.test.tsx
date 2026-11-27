import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import LoginPage, { metadata } from "@/app/login/page"
import { installAuthGuards } from "@/test/auth-test-support"

vi.mock("@/components/auth/login-flow", () => ({ LoginFlow: () => <div>Sign-in boundary</div> }))
let guards: ReturnType<typeof installAuthGuards>
beforeEach(() => {
  guards = installAuthGuards()
})
afterEach(() => {
  guards.finish()
  vi.restoreAllMocks()
})

describe("LoginPage", () => {
  it("exports static, account-independent metadata", () => {
    expect(metadata.title).toBe("Teacher sign-in")
    expect(metadata.description).toContain("administrator-managed")
  })
  it("renders a named main landmark, branding and client playground links", () => {
    render(<LoginPage />)
    const main = screen.getByRole("main", { name: "Teacher Sign-In" })
    expect(main).toHaveAttribute("id", "main-content")
    expect(main).toHaveAttribute("tabindex", "-1")
    expect(screen.getByRole("heading", { level: 1, name: "Teacher Sign-In" })).toBeVisible()
    expect(screen.getByRole("link", { name: "StructLab playground" })).toHaveAttribute("href", "/")
    expect(screen.getByRole("link", { name: "Back to playground" })).toHaveAttribute("href", "/")
    expect(screen.getByText("Reloading the page signs you out.")).toBeVisible()
    expect(screen.queryByRole("link", { name: /students/i })).not.toBeInTheDocument()
  })
})
