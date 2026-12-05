import { describe, expect, it } from "vitest"
import {
  appendArray,
  ARRAY_IDLE_COMPLEXITY,
  createArrayInitialFrame,
  createArrayState,
} from "@/components/structures/array/engine"
import {
  createStackInitialFrame,
  createStackState,
  pushStack,
  STACK_IDLE_COMPLEXITY,
} from "@/components/structures/stack/engine"
import {
  createQueueInitialFrame,
  createQueueState,
  enqueueQueue,
  QUEUE_IDLE_COMPLEXITY,
} from "@/components/structures/queue/engine"
import {
  createDequeInitialFrame,
  createDequeState,
  pushBackDeque,
  DEQUE_IDLE_COMPLEXITY,
} from "@/components/structures/deque/engine"
import {
  appendLinkedList,
  createLinkedListInitialFrame,
  createLinkedListState,
  LINKED_LIST_IDLE_COMPLEXITY,
} from "@/components/structures/linked-list/engine"
import type { Complexity, TraceFrame } from "@/lib/structures/types"

function verifyLifecycle<S extends { nextFrameId: number }>(
  input: S,
  factory: (state: S) => TraceFrame<S>,
  append: (state: S, value: number) => TraceFrame<S>[],
  idle: Complexity,
) {
  const original = structuredClone(input)
  const frame = factory(input)
  const saved = structuredClone(frame)
  expect(frame).toMatchObject({
    operation: "initial",
    phase: "state",
    detail: "Initial state before any operation.",
    feedback: "neutral",
    highlights: [],
    boundary: true,
    complexity: idle,
  })
  expect(frame.state).not.toBe(input)
  expect(frame.state).toEqual({ ...original, nextFrameId: 1 })
  const frames = append(frame.state, 42)
  expect(frames[0].id).toBe(frame.id.replace(/0$/, "1"))
  expect(frames.map((entry) => entry.boundary)).toEqual(
    frames.map((_, index) => index === frames.length - 1),
  )
  const next = frames[frames.length - 1].state
  const later = append(next, 77)
  expect(later[0].id).toBe(frame.id.replace(/0$/, String(next.nextFrameId)))
  expect(later[later.length - 1].state.nextFrameId).toBe(1 + frames.length + later.length)
  expect(frame).toEqual(saved)
  expect(input).toEqual(original)
  return later[later.length - 1].state
}

const engines = [
  {
    name: "Array",
    verify(values: number[]) {
      const final = verifyLifecycle(
        createArrayState({ initialValues: values }),
        createArrayInitialFrame,
        appendArray,
        ARRAY_IDLE_COMPLEXITY,
      )
      expect(final.items.map((item) => item.value)).toEqual([...values, 42, 77])
      expect(final.nextItemId).toBe(values.length + 2)
    },
  },
  {
    name: "Stack",
    verify(values: number[]) {
      const final = verifyLifecycle(
        createStackState({ initialValues: values }),
        createStackInitialFrame,
        pushStack,
        STACK_IDLE_COMPLEXITY,
      )
      expect(final.items.map((item) => item.value)).toEqual([...values, 42, 77])
      expect(final.nextItemId).toBe(values.length + 2)
    },
  },
  {
    name: "Queue",
    verify(values: number[]) {
      const final = verifyLifecycle(
        createQueueState({ initialValues: values }),
        createQueueInitialFrame,
        enqueueQueue,
        QUEUE_IDLE_COMPLEXITY,
      )
      expect(final.items.map((item) => item.value)).toEqual([...values, 42, 77])
      expect(final.nextItemId).toBe(values.length + 2)
    },
  },
  {
    name: "Deque",
    verify(values: number[]) {
      const final = verifyLifecycle(
        createDequeState({ initialValues: values }),
        createDequeInitialFrame,
        pushBackDeque,
        DEQUE_IDLE_COMPLEXITY,
      )
      expect(final.items.map((item) => item.value)).toEqual([...values, 42, 77])
      expect(final.nextItemId).toBe(values.length + 2)
    },
  },
  {
    name: "Linked List",
    verify(values: number[]) {
      const final = verifyLifecycle(
        createLinkedListState({ initialValues: values }),
        createLinkedListInitialFrame,
        appendLinkedList,
        LINKED_LIST_IDLE_COMPLEXITY,
      )
      expect(final.nodes.map((node) => node.value)).toEqual([...values, 42, 77])
      expect(final.nextNodeId).toBe(values.length + 3)
      expect(final.nextAddress).toBe(0x1000 + (values.length + 2) * 0x10)
    },
  },
]

describe.each(engines)("$name genuine initial snapshot lifecycle", ({ verify }) => {
  it.each([
    { label: "empty", values: [] },
    { label: "populated", values: [12, 7, 24] },
  ])(
    "preserves the $label initial snapshot and allocation counters through later operations",
    ({ values }) => verify(values),
  )
})
