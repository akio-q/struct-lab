import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { LinkedListView } from "@/components/structures/linked-list-view"

const control = vi.hoisted(() => ({ refuse: true }))
vi.mock("@/hooks/use-trace-player", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-trace-player")>()
  return {
    ...actual,
    useTracePlayer: ((options) => {
      const player = actual.useTracePlayer(options)
      return {
        ...player,
        appendFrames: (...args) => (control.refuse ? false : player.appendFrames(...args)),
      }
    }) as typeof actual.useTracePlayer,
  }
})

describe("Linked List accepted-only cleanup", () => {
  it("an authoritative refusal preserves target, pointer selection and visible history", () => {
    render(<LinkedListView />)
    fireEvent.change(screen.getByLabelText("Target node"), {
      target: { value: "linked-list-node-2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "prev pointer of 7 to 12" }))
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeInTheDocument()
    expect(screen.getByText("Step 1 of 1")).toBeInTheDocument()
    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("3")
    control.refuse = false
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument()
    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument()
  })
})
