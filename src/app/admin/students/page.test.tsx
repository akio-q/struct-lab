import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import StudentsPage, { metadata } from "@/app/admin/students/page"

vi.mock("@/components/students/student-listing", () => ({
  StudentListing: () => <div>Neutral listing boundary</div>,
}))

describe("StudentsPage static shell", () => {
  it("exports account-independent metadata", () => {
    expect(metadata).toEqual({
      title: "Students",
      description: "Student listing for administrator-managed teacher accounts in StructLab.",
    })
  })
  it("renders one named main landmark, branding and application navigation", () => {
    render(<StudentsPage />)
    expect(screen.getAllByRole("main")).toHaveLength(1)
    expect(screen.getByRole("main", { name: "Students" })).toHaveAttribute("id", "main-content")
    expect(screen.getByRole("main")).toHaveAttribute("tabindex", "-1")
    expect(screen.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
    expect(screen.getByRole("link", { name: "StructLab playground" })).toHaveAttribute("href", "/")
    expect(screen.getByRole("link", { name: "Back to playground" })).toHaveAttribute("href", "/")
    expect(screen.getByText("Neutral listing boundary")).toBeVisible()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })
})
