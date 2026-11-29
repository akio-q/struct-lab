import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import RegisterPage, { metadata } from "@/app/register/page"

describe("RegisterPage", () => {
  it("provides route metadata", () => {
    expect(metadata.title).toBe("Student registration")
    expect(metadata.description).toContain("No account or password")
  })

  it("names the focusable main landmark and keeps playground navigation available", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    render(<RegisterPage />)
    const main = screen.getByRole("main", { name: "Student registration" })
    expect(main).toHaveAttribute("id", "main-content")
    expect(main).toHaveAttribute("tabindex", "-1")
    expect(screen.getByRole("heading", { level: 1, name: "Student registration" })).toBeVisible()
    expect(
      screen
        .getAllByRole("link", { name: "Back to playground" })
        .every((link) => link.getAttribute("href") === "/"),
    ).toBe(true)
    vi.unstubAllEnvs()
  })
})
