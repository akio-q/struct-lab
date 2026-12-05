import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LinkedListView } from "@/components/structures/linked-list-view"

function finishTrace() {
  for (let step = 0; step < 30; step += 1) {
    const stepForward = screen.getByRole("button", { name: "Step forward" })

    if (stepForward.hasAttribute("disabled")) {
      return
    }

    fireEvent.click(stepForward)
  }

  throw new Error("Trace did not reach its final frame.")
}

function cardValues(): string[] {
  return screen
    .getAllByTestId(/^linked-list-card-/)
    .map((card) => card.getAttribute("data-testid") ?? "")
    .map((testId) => {
      const card = screen.getByTestId(testId)
      const value = card.querySelector("[data-testid^='linked-list-value-']")

      return value?.textContent ?? ""
    })
}

const VALUE_CONTROLS = ["Prepend", "Append"] as const
const TARGET_CONTROLS = ["Insert before", "Insert after", "Remove"] as const
const ALL_MUTATION_CONTROLS = [...VALUE_CONTROLS, ...TARGET_CONTROLS] as const

function advancePlayback(steps = 1) {
  for (let index = 0; index < steps; index += 1) {
    act(() => vi.advanceTimersByTime(700))
  }
}

function selectTarget(id: string) {
  fireEvent.change(screen.getByLabelText("Target node"), { target: { value: id } })
}

describe("Linked List automatic selection lifecycle", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("does not resurrect a target when a branch reuses its node ID after replay rewind", () => {
    render(<LinkedListView />)
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    selectTarget("linked-list-node-4")
    fireEvent.click(screen.getByRole("button", { name: "Play" }))
    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "77" } })
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    expect(screen.getByTestId("linked-list-value-linked-list-node-4")).toHaveTextContent("77")
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    expectTargetControlsDisabled()
    selectTarget("linked-list-node-4")
    expectTargetControlsEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    advancePlayback(2)
    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("3")
    expect(screen.getByLabelText("Target node")).toHaveValue("")
  })

  it("permanently clears a target reselected during removal locate before automatic unlink", () => {
    render(<LinkedListView />)
    selectTarget("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    selectTarget("linked-list-node-2")
    advancePlayback(2)
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    fireEvent.click(screen.getByRole("button", { name: "Play" }))
    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    expectTargetControlsDisabled()
  })

  it("permanently clears an absent pointer source during automatic replay", () => {
    render(<LinkedListView />)
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    fireEvent.click(screen.getByRole("button", { name: "prev pointer of 42 to 24" }))
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Play" }))
    advancePlayback(2)
    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Relink selected pointer to 12" }),
    ).not.toBeInTheDocument()
  })

  it("preserves a valid explicit target through ordinary automatic operations", () => {
    render(<LinkedListView />)
    selectTarget("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "Insert after" }))
    advancePlayback(2)
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expectTargetControlsEnabled()
    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("5")
  })

  it("preserves a still-present target through Play-at-end rewind and automatic replay", () => {
    render(<LinkedListView />)
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    selectTarget("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "Play" }))
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    advancePlayback(2)
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expectTargetControlsEnabled()
  })

  it("preserves explicit selection through Repair and restores targeted mutation after repair", () => {
    render(<LinkedListView />)
    selectTarget("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "next pointer of 12 to 7" }))
    fireEvent.click(screen.getByRole("button", { name: "Relink selected pointer to 24" }))
    advancePlayback()
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expectAllMutationControlsDisabled()
    expect(screen.getByRole("button", { name: "Traverse" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Repair links" }))
    advancePlayback()
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expectTargetControlsEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Insert before" }))
    advancePlayback(2)
    expect(cardValues()).toEqual(["12", "42", "7", "24"])
  })

  it.each([
    "Reset",
    "Step back",
    "Step log",
    "Keyboard back",
    "Keyboard forward",
    "Keyboard Reset",
  ])("%s clears target and pointer selections on explicit historical navigation", (navigation) => {
    render(<LinkedListView />)
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    if (navigation === "Keyboard forward") {
      fireEvent.click(screen.getByRole("button", { name: "Reset trace" }))
    }
    selectTarget("linked-list-node-2")
    fireEvent.click(screen.getByRole("button", { name: "prev pointer of 7 to 12" }))
    if (navigation === "Reset") fireEvent.click(screen.getByRole("button", { name: "Reset trace" }))
    if (navigation === "Step back")
      fireEvent.click(screen.getByRole("button", { name: "Step back" }))
    if (navigation === "Step log")
      fireEvent.click(
        within(screen.getByRole("list", { name: "Trace steps" })).getAllByRole("button")[0],
      )
    if (navigation.startsWith("Keyboard"))
      fireEvent.keyDown(window, {
        key:
          navigation === "Keyboard Reset"
            ? "Home"
            : navigation === "Keyboard back"
              ? "ArrowLeft"
              : "ArrowRight",
      })
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument()
  })

  it("branches from an explicitly selected historical terminal boundary", () => {
    render(<LinkedListView />)
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    advancePlayback()
    const log = screen.getByRole("list", { name: "Trace steps" })
    fireEvent.click(within(log).getByRole("button", { name: /Appended 42; tail is 42, size 4/ }))
    selectTarget("linked-list-node-4")
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "77" } })
    fireEvent.click(screen.getByRole("button", { name: "Insert after" }))
    advancePlayback(2)
    expect(cardValues()).toEqual(["12", "7", "24", "42", "77"])
    expect(within(log).queryByText("Appended 99; tail is 99, size 5.")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-4")
  })
})

function expectValueControlsEnabled() {
  for (const name of VALUE_CONTROLS) {
    expect(screen.getByRole("button", { name })).toBeEnabled()
  }
}

function expectTargetControlsDisabled() {
  for (const name of TARGET_CONTROLS) {
    expect(screen.getByRole("button", { name })).toBeDisabled()
  }
}

function expectTargetControlsEnabled() {
  for (const name of TARGET_CONTROLS) {
    expect(screen.getByRole("button", { name })).toBeEnabled()
  }
}

function expectAllMutationControlsDisabled() {
  for (const name of ALL_MUTATION_CONTROLS) {
    expect(screen.getByRole("button", { name })).toBeDisabled()
  }
}

describe("LinkedListView", () => {
  it("renders the stage, operations, and inspector without an implicit target", () => {
    render(<LinkedListView />)

    expect(screen.getByRole("heading", { name: "Doubly Linked List" })).toBeVisible()
    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("3")
    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("linked")
    expect(screen.getByLabelText("Value")).toHaveValue(42)
    expect(screen.getByLabelText("Target node")).toHaveValue("")

    expectValueControlsEnabled()
    expectTargetControlsDisabled()
    expect(screen.getByRole("button", { name: "Traverse" })).toBeEnabled()

    expect(screen.getByText("initial · state")).toBeInTheDocument()
    expect(screen.getAllByText("Initial state before any operation.").length).toBeGreaterThan(0)
    expect(screen.getByText(/Prepend and append are O\(1\)/)).toBeInTheDocument()

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    for (const label of [
      "head",
      "head address",
      "tail",
      "tail address",
      "size",
      "integrity",
      "next address",
    ]) {
      expect(within(inspector).getByText(label)).toBeInTheDocument()
    }

    expect(within(inspector).getByText("12")).toBeInTheDocument()
    expect(within(inspector).getByText("24")).toBeInTheDocument()
    expect(within(inspector).getAllByText("0x1000").length).toBeGreaterThanOrEqual(1)
    expect(within(inspector).getAllByText("0x1020").length).toBeGreaterThanOrEqual(1)
    expect(within(inspector).getAllByText("0x1030")).toHaveLength(2)
    expect(within(inspector).getByText("ok")).toBeInTheDocument()

    expect(screen.getByText("Step 1 of 1")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reset trace" })).toBeDisabled()
  })

  it("enables target operations only after an explicit target selection", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Target node"), {
      target: { value: "linked-list-node-2" },
    })

    expect(screen.getByLabelText("Target node")).toHaveValue("linked-list-node-2")
    expectTargetControlsEnabled()
  })

  it("shows an address on every node card", () => {
    render(<LinkedListView />)

    expect(screen.getByTestId("linked-list-address-linked-list-node-1")).toHaveTextContent("0x1000")
    expect(screen.getByTestId("linked-list-address-linked-list-node-2")).toHaveTextContent("0x1010")
    expect(screen.getByTestId("linked-list-address-linked-list-node-3")).toHaveTextContent("0x1020")
  })

  it("prepends a value, assigns the next address, and records trace frames", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))

    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("4")
    expect(screen.getByTestId("linked-list-value-linked-list-node-4")).toHaveTextContent("99")
    expect(screen.getByTestId("linked-list-address-linked-list-node-4")).toHaveTextContent("0x1030")
    expect(cardValues()).toEqual(["99", "12", "7", "24"])
    expect(screen.getByText("prepend · link")).toBeInTheDocument()
    expect(
      within(screen.getByRole("list")).getByText("Link 99 before 12 and update the head."),
    ).toBeInTheDocument()
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument()

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    expect(within(inspector).getByText("99")).toBeInTheDocument()
    expect(within(inspector).getAllByText("0x1030").length).toBeGreaterThanOrEqual(1)
  })

  it("blocks new operations until the current operation finishes", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))

    expect(screen.getByTestId("operation-availability")).toHaveTextContent(
      "Finish the current operation to run another.",
    )
    expectAllMutationControlsDisabled()
    expect(screen.getByRole("button", { name: "Traverse" })).toBeDisabled()

    finishTrace()

    expect(screen.queryByTestId("operation-availability")).not.toBeInTheDocument()
    expectValueControlsEnabled()
    expect(screen.getByRole("button", { name: "Traverse" })).toBeEnabled()
  })

  it("appends a value at the tail", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "5" } })
    fireEvent.click(screen.getByRole("button", { name: "Append" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("4")
    expect(cardValues()).toEqual(["12", "7", "24", "5"])
    expect(
      within(screen.getByRole("list")).getByText("Appended 5; tail is 5, size 4."),
    ).toBeInTheDocument()
  })

  it("inserts a value after the selected target node", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Target node"), {
      target: { value: "linked-list-node-2" },
    })
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "Insert after" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("4")
    expect(cardValues()).toEqual(["12", "7", "99", "24"])
    expect(
      within(screen.getByRole("list")).getByText("Inserted 99 after 7; size 4."),
    ).toBeInTheDocument()
  })

  it("inserts a value before the selected target node", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Target node"), {
      target: { value: "linked-list-node-2" },
    })
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "Insert before" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("4")
    expect(cardValues()).toEqual(["12", "99", "7", "24"])
    expect(
      within(screen.getByRole("list")).getByText("Inserted 99 before 7; size 4."),
    ).toBeInTheDocument()
  })

  it("removes the selected target node and clears the stale selection", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Target node"), {
      target: { value: "linked-list-node-2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("2")
    expect(screen.getByTestId("linked-list-link-count")).toHaveTextContent("2 links")
    expect(
      within(screen.getByRole("list")).getByText("Removed 7; 2 nodes remain."),
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Target node")).toHaveValue("")
    expectTargetControlsDisabled()

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    expect(within(inspector).queryByText("node 7")).not.toBeInTheDocument()
    expect(within(inspector).getByText("node 12")).toBeInTheDocument()
    expect(within(inspector).getByText("node 24")).toBeInTheDocument()
  })

  it("traverses from head to tail", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "Traverse" }))

    expect(screen.getByText("traverse · start")).toBeInTheDocument()
    expect(screen.getByText("Step 2 of 5")).toBeInTheDocument()

    finishTrace()

    expect(
      within(screen.getByRole("list")).getByText(
        "Traversal visited all 3 nodes and reached the tail.",
      ),
    ).toBeInTheDocument()
  })

  it("steps forward and resets playback", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))

    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Step forward" }))

    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument()
    expect(screen.getByText("prepend · complete")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }))

    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument()
    expect(screen.getByText("initial · state")).toBeInTheDocument()
  })

  it("relinks a pointer and repairs the resulting integrity issues", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "next pointer of 12 to 7" }))

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    expect(within(inspector).getByText("12.next → 7")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Relink selected pointer to 24" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("broken")
    expect(screen.getByTestId("linked-list-integrity-warning")).toHaveTextContent("Broken links")
    expect(
      within(screen.getByRole("list")).getByText(
        "Relinked 12.next to 24; 1 pointer issue still remains.",
      ),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Repair links" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("linked")
    expect(screen.queryByTestId("linked-list-integrity-warning")).not.toBeInTheDocument()
  })

  it("blocks structural mutations while links are broken and restores them after repair", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "next pointer of 12 to 7" }))
    fireEvent.click(screen.getByRole("button", { name: "Relink selected pointer to 24" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("broken")
    expectAllMutationControlsDisabled()

    // Diagnostic traversal and pointer surgery stay available while broken.
    expect(screen.getByRole("button", { name: "Traverse" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Repair links" })).toBeEnabled()

    fireEvent.click(screen.getByRole("button", { name: "Traverse" }))
    finishTrace()

    expect(
      within(screen.getByRole("list")).getByText(/after visiting 2 of 3 nodes/),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "next pointer of 7 to 24" }))

    expect(screen.getByRole("button", { name: "Relink selected pointer to 12" })).toBeEnabled()

    fireEvent.click(screen.getByRole("button", { name: "Repair links" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("linked")
    expectValueControlsEnabled()
    expectTargetControlsDisabled()
    expect(screen.getByRole("button", { name: "Traverse" })).toBeEnabled()

    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))
    finishTrace()

    expect(cardValues()).toEqual(["99", "12", "7", "24"])
    expect(
      within(screen.getByRole("list")).getByText("Prepended 99; head is 99, size 4."),
    ).toBeInTheDocument()
  })

  it("blocks structural mutations on a cycle and recovers after repair", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "next pointer of 7 to 24" }))
    fireEvent.click(screen.getByRole("button", { name: "Relink selected pointer to 12" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("cycle")
    expectAllMutationControlsDisabled()

    fireEvent.click(screen.getByRole("button", { name: "Traverse" }))
    finishTrace()

    expect(within(screen.getByRole("list")).getByText(/entered a cycle/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Repair links" }))
    finishTrace()

    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("linked")
    expectValueControlsEnabled()
  })

  it("clears a selected pointer without relinking", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "prev pointer of 7 to 12" }))

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    expect(within(inspector).getByText("7.prev → 12")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }))

    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument()
    expect(screen.getByTestId("linked-list-hint")).toHaveTextContent(
      "Next pointers run above the nodes; prev pointers run below.",
    )
  })

  it("clears a pointer selection when resetting the trace", () => {
    render(<LinkedListView />)

    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))
    finishTrace()
    fireEvent.click(screen.getByRole("button", { name: "prev pointer of 7 to 12" }))

    expect(screen.getByRole("button", { name: "Clear selection" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }))

    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument()
  })

  it("shows an empty state after removing every node", () => {
    render(<LinkedListView />)

    for (const id of ["linked-list-node-1", "linked-list-node-2", "linked-list-node-3"]) {
      fireEvent.change(screen.getByLabelText("Target node"), { target: { value: id } })
      fireEvent.click(screen.getByRole("button", { name: "Remove" }))
      finishTrace()
    }

    expect(screen.getByText("The linked list is empty.")).toBeInTheDocument()
    expect(screen.getByTestId("linked-list-size")).toHaveTextContent("0")
    expect(screen.getByTestId("linked-list-status")).toHaveTextContent("empty")
    expect(screen.getByLabelText("Target node")).toBeDisabled()

    expectTargetControlsDisabled()

    for (const name of ["Prepend", "Append", "Traverse"]) {
      expect(screen.getByRole("button", { name })).toBeEnabled()
    }

    const inspector = screen.getByRole("complementary", { name: "Linked list inspector" })

    expect(within(inspector).getByText(/No nodes to address yet/)).toBeInTheDocument()
    expect(within(inspector).getAllByText("null").length).toBeGreaterThanOrEqual(2)
  })

  it("validates empty numeric input before inserting", () => {
    render(<LinkedListView />)

    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Prepend" }))

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a finite number for the value.")
    expect(screen.getByLabelText("Value")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Value")).toHaveFocus()
    expect(screen.getByText("Step 1 of 1")).toBeInTheDocument()
    expect(screen.queryByText("prepend · link")).not.toBeInTheDocument()
  })

  it("changes playback speed with the bracket shortcut", () => {
    render(<LinkedListView />)

    fireEvent.keyDown(window, { code: "BracketRight", key: "]" })

    expect(screen.getByRole("button", { name: "1.5×" })).toHaveAttribute("aria-pressed", "true")
  })
})
