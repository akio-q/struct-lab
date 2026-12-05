import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { ComplexityBadge } from "@/components/structures/shared/complexity-badge"
import { appendArray, createArrayState } from "@/components/structures/array/engine"
import { createStackState, popStack } from "@/components/structures/stack/engine"
import { createQueueState, dequeueQueue } from "@/components/structures/queue/engine"
import { createDequeState, popBackDeque } from "@/components/structures/deque/engine"
import { createLinkedListState, appendLinkedList } from "@/components/structures/linked-list/engine"

describe("ComplexityBadge", () => {
  it("renders time, space, and the explanatory note", () => {
    render(
      <ComplexityBadge
        complexity={{ time: "O(1)", space: "O(n)", note: "Indexed access is constant time." }}
      />,
    )

    expect(screen.getByText("O(1)")).toBeInTheDocument()
    expect(screen.getByText("O(n)")).toBeInTheDocument()
    expect(screen.getByText("Indexed access is constant time.")).toBeInTheDocument()
  })

  it("visibly defines Model time, Data space, n and excluded overhead", () => {
    const { container } = render(
      <ComplexityBadge complexity={{ time: "O(1)", space: "O(n)", note: "Example." }} />,
    )
    expect(screen.getByText("Model time")).toBeVisible()
    expect(screen.getByText("Data space")).toBeVisible()
    const explanation = screen.getByText(/not total application runtime/i)
    expect(explanation).toBeVisible()
    expect(explanation).toHaveTextContent(/modeled action or current.*step/i)
    expect(explanation).toHaveTextContent(/stored item\/node records/i)
    expect(explanation).toHaveTextContent(/not auxiliary allocations/i)
    expect(explanation).toHaveTextContent(/modeled spare capacity/i)
    expect(explanation).toHaveTextContent(/retained trace history/i)
    expect(explanation).toHaveTextContent(/n is the stored item\/node count/i)
    expect(explanation).toHaveTextContent(/trace generation and rendering.*separate overhead/i)
    expect(container.querySelectorAll("button, [role='tooltip']")).toHaveLength(0)
  })

  it.each([
    { name: "Array", frame: () => appendArray(createArrayState({ initialValues: [1, 2] }), 3)[0] },
    { name: "Stack", frame: () => popStack(createStackState({ initialValues: [1, 2] }))[0] },
    { name: "Queue", frame: () => dequeueQueue(createQueueState({ initialValues: [1, 2] }))[0] },
    { name: "Deque", frame: () => popBackDeque(createDequeState({ initialValues: [1, 2] }))[0] },
    {
      name: "Linked List",
      frame: () => appendLinkedList(createLinkedListState({ initialValues: [1, 2] }), 3)[0],
    },
  ])("renders actual $name modeled and engine costs together", ({ frame }) => {
    const complexity = frame().complexity
    render(<ComplexityBadge complexity={complexity} />)
    expect(screen.getByText(complexity.note)).toBeVisible()
    expect(screen.getByText(complexity.note)).toHaveTextContent(/Model:.*O\(1\)/)
    expect(screen.getByText(complexity.note)).toHaveTextContent(/Engine:.*O\(n\)/)
    expect(screen.getByText("Model time")).toBeVisible()
    expect(screen.getByText("Data space")).toBeVisible()
  })
})
