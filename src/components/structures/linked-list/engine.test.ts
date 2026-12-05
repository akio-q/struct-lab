import { describe, expect, it } from "vitest"
import {
  appendLinkedList,
  checkLinkedListIntegrity,
  createLinkedListInitialFrame,
  createLinkedListState,
  detachLinkedListPointer,
  findLinkedListNode,
  formatLinkedListAddress,
  insertLinkedListAfter,
  insertLinkedListBefore,
  isLinkedListEmpty,
  linkedListEdgeId,
  linkedListHeadNode,
  linkedListNodeId,
  linkedListNodeIndex,
  linkedListLinks,
  linkedListSize,
  linkedListTailNode,
  prependLinkedList,
  relinkLinkedListPointer,
  removeLinkedListNode,
  repairLinkedListLinks,
  traverseLinkedList,
  type LinkedListFrame,
  type LinkedListNode,
  type LinkedListState,
} from "@/components/structures/linked-list/engine"

function patchNode(
  state: LinkedListState,
  id: string,
  patch: Partial<LinkedListNode>,
): LinkedListState {
  return {
    ...state,
    nodes: state.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
  }
}

function integrityCodes(state: LinkedListState): string[] {
  return checkLinkedListIntegrity(state).issues.map((issue) => issue.code)
}

describe("linked list educational cost model", () => {
  const structural = [
    { name: "prepend", run: (state: LinkedListState) => prependLinkedList(state, 4) },
    { name: "append", run: (state: LinkedListState) => appendLinkedList(state, 4) },
    {
      name: "insert before",
      run: (state: LinkedListState) => insertLinkedListBefore(state, "linked-list-node-2", 4),
    },
    {
      name: "insert after",
      run: (state: LinkedListState) => insertLinkedListAfter(state, "linked-list-node-2", 4),
    },
    {
      name: "remove",
      run: (state: LinkedListState) => removeLinkedListNode(state, "linked-list-node-2"),
    },
  ]

  it.each(structural)(
    "separates $name rewiring from validation and array reconstruction",
    ({ name, run }) => {
      for (const frame of run(createLinkedListState({ initialValues: [1, 2, 3] }))) {
        const note = frame.complexity.note
        expect(frame.complexity.time).toBe("O(1)")
        expect(note).toMatch(/Model:.*O\(1\)/)
        expect(note).toMatch(/validation.*O\(n\) time.*O\(n\) working space/i)
        expect(note).toMatch(/expected O\(1\) Map\/Set/)
        expect(note).toMatch(/array.*O\(n\) time.*O\(n\) new array space/i)
        if (name === "prepend" || name === "append") expect(note).not.toMatch(/lookup|search/i)
        else expect(note).toMatch(/ID\/index lookup.*O\(n\)/)
      }
    },
  )

  it.each(structural)(
    "identifies validation as the measured action when $name is rejected",
    ({ run }) => {
      const broken = patchNode(
        createLinkedListState({ initialValues: [1, 2] }),
        "linked-list-node-1",
        { nextId: null },
      )
      const [frame] = run(broken)
      expect(frame.phase).toBe("rejected")
      expect(frame.complexity.time).toBe("O(n)")
      expect(frame.complexity.note).toMatch(/measures.*validation/i)
      expect(frame.complexity.note).toContain("O(n) working space")
      expect(frame.state.nodes).toBe(broken.nodes)
      expect(frame.state.nextNodeId).toBe(broken.nextNodeId)
      expect(frame.state.nextAddress).toBe(broken.nextAddress)
    },
  )

  it.each([
    {
      name: "insert before",
      structural: true,
      run: (state: LinkedListState) => insertLinkedListBefore(state, "missing", 4),
    },
    {
      name: "insert after",
      structural: true,
      run: (state: LinkedListState) => insertLinkedListAfter(state, "missing", 4),
    },
    {
      name: "remove",
      structural: true,
      run: (state: LinkedListState) => removeLinkedListNode(state, "missing"),
    },
    {
      name: "detach source",
      structural: false,
      run: (state: LinkedListState) => detachLinkedListPointer(state, "missing", "next"),
    },
    {
      name: "relink source",
      structural: false,
      run: (state: LinkedListState) =>
        relinkLinkedListPointer(state, "missing", "next", "linked-list-node-1"),
    },
    {
      name: "relink target",
      structural: false,
      run: (state: LinkedListState) =>
        relinkLinkedListPointer(state, "linked-list-node-1", "next", "missing"),
    },
  ])("measures actual missing-node lookup for $name", ({ structural, run }) => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const [frame] = run(state)
    expect(frame.phase).toBe("missing")
    expect(frame.complexity.time).toBe("O(n)")
    expect(frame.complexity.note).toMatch(/measures.*ID lookup/i)
    expect(frame.complexity.note).toMatch(/no links change/i)
    if (structural) expect(frame.complexity.note).toMatch(/preceding.*validation.*O\(n\)/i)
    else expect(frame.complexity.note).not.toMatch(/preceding.*validation/i)
    expect(frame.state.nodes).toBe(state.nodes)
  })

  it.each([
    {
      name: "detach",
      run: (state: LinkedListState) => detachLinkedListPointer(state, "linked-list-node-1", "next"),
    },
    {
      name: "relink",
      run: (state: LinkedListState) =>
        relinkLinkedListPointer(state, "linked-list-node-1", "next", "linked-list-node-3"),
    },
  ])("separates $name pointer changes from lookup, mapping and validation", ({ run }) => {
    for (const frame of run(createLinkedListState({ initialValues: [1, 2, 3] }))) {
      expect(frame.complexity.time).toBe("O(1)")
      expect(frame.complexity.note).toMatch(/Model:.*O\(1\)/)
      expect(frame.complexity.note).toMatch(/ID lookup.*O\(n\)/)
      expect(frame.complexity.note).toMatch(/array.*O\(n\).*new array space/i)
      expect(frame.complexity.note).toMatch(/validation.*O\(n\) time.*O\(n\) working space/i)
    }
  })

  it.each([
    {
      name: "null pointer",
      run: (state: LinkedListState) => detachLinkedListPointer(state, "linked-list-node-2", "next"),
    },
    {
      name: "existing link",
      run: (state: LinkedListState) =>
        relinkLinkedListPointer(state, "linked-list-node-1", "next", "linked-list-node-2"),
    },
  ])("qualifies $name no-op inspection with worst-case ID resolution", ({ run }) => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const [frame] = run(state)
    expect(frame.phase).toBe("noop")
    expect(frame.complexity.time).toBe("O(1)")
    expect(frame.complexity.note).toMatch(/Model:.*O\(1\)/)
    expect(frame.complexity.note).toMatch(/ID lookup.*O\(n\) worst-case/)
    expect(frame.complexity.note).toMatch(/no integrity pass/i)
    expect(frame.state.nodes).toBe(state.nodes)
  })

  it.each([
    { name: "traverse", run: traverseLinkedList },
    { name: "repair", run: repairLinkedListLinks },
  ])("explains validation and working memory in $name", ({ run }) => {
    const healthy = createLinkedListState({ initialValues: [1, 2] })
    const broken = patchNode(healthy, "linked-list-node-1", { nextId: null })
    for (const frame of [...run(healthy), ...run(broken)]) {
      expect(frame.complexity.time).toBe("O(n)")
      expect(frame.complexity.note).toMatch(/validation/i)
      expect(frame.complexity.note).toContain("O(n) working space")
    }
  })

  it("qualifies the idle rewiring model with engine validation and reconstruction", () => {
    const note = createLinkedListInitialFrame(createLinkedListState()).complexity.note
    expect(note).toMatch(/Model:.*O\(1\)/)
    expect(note).toMatch(/Engine:.*validation.*O\(n\)/)
    expect(note).toMatch(/array/i)
  })
})

describe("createLinkedListState", () => {
  it("creates an empty list with null head and tail", () => {
    const state = createLinkedListState()

    expect(state.nodes).toEqual([])
    expect(state.headId).toBeNull()
    expect(state.tailId).toBeNull()
    expect(state.nextNodeId).toBe(1)
    expect(state.nextAddress).toBe(0x1000)
    expect(state.nextFrameId).toBe(0)
    expect(isLinkedListEmpty(state)).toBe(true)
    expect(linkedListSize(state)).toBe(0)
    expect(linkedListHeadNode(state)).toBeNull()
    expect(linkedListTailNode(state)).toBeNull()
    expect(checkLinkedListIntegrity(state)).toEqual({ status: "ok", issues: [] })
  })

  it("seeds nodes with stable ids, values, addresses, and bidirectional links", () => {
    const state = createLinkedListState({ initialValues: [12, 7, 24] })

    expect(state.nodes.map((node) => node.id)).toEqual([
      "linked-list-node-1",
      "linked-list-node-2",
      "linked-list-node-3",
    ])
    expect(state.nodes.map((node) => node.value)).toEqual([12, 7, 24])
    expect(state.nodes.map((node) => node.address)).toEqual(["0x1000", "0x1010", "0x1020"])
    expect(state.nodes.map((node) => [node.prevId, node.nextId])).toEqual([
      [null, "linked-list-node-2"],
      ["linked-list-node-1", "linked-list-node-3"],
      ["linked-list-node-2", null],
    ])
    expect(state.headId).toBe("linked-list-node-1")
    expect(state.tailId).toBe("linked-list-node-3")
    expect(state.nextNodeId).toBe(4)
    expect(state.nextAddress).toBe(0x1030)
  })

  it("formats pseudo-memory addresses and stable node ids", () => {
    expect(linkedListNodeId(7)).toBe("linked-list-node-7")
    expect(formatLinkedListAddress(0x1000)).toBe("0x1000")
    expect(formatLinkedListAddress(0x10a0)).toBe("0x10A0")
    expect(formatLinkedListAddress(0)).toBe("0x0000")
    expect(formatLinkedListAddress(-4)).toBe("0x0000")
    expect(formatLinkedListAddress(Number.NaN)).toBe("0x0000")
  })

  it("exposes head, tail, lookup, and index helpers", () => {
    const state = createLinkedListState({ initialValues: [12, 7, 24] })

    expect(linkedListSize(state)).toBe(3)
    expect(isLinkedListEmpty(state)).toBe(false)
    expect(linkedListHeadNode(state)).toEqual(state.nodes[0])
    expect(linkedListTailNode(state)).toEqual(state.nodes[2])
    expect(findLinkedListNode(state, "linked-list-node-2")).toEqual(state.nodes[1])
    expect(findLinkedListNode(state, null)).toBeNull()
    expect(findLinkedListNode(state, "missing")).toBeNull()
    expect(linkedListNodeIndex(state, "linked-list-node-2")).toBe(1)
    expect(linkedListNodeIndex(state, "missing")).toBe(-1)
    expect(linkedListNodeIndex(state, null)).toBe(-1)
  })
})

describe("checkLinkedListIntegrity", () => {
  it("accepts a healthy list in both directions", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3, 4] })

    expect(checkLinkedListIntegrity(state)).toEqual({ status: "ok", issues: [] })
  })

  it("detects a broken prev pointer", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
      {
        prevId: null,
      },
    )
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrity.issues).toContainEqual(
      expect.objectContaining({ code: "prev-mismatch", nodeId: "linked-list-node-2" }),
    )
  })

  it("detects a broken next pointer", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
      {
        nextId: null,
      },
    )
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrity.issues).toContainEqual(
      expect.objectContaining({ code: "next-mismatch", nodeId: "linked-list-node-2" }),
    )
  })

  it("detects a pointer to a missing node", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-1",
      {
        nextId: "linked-list-node-404",
      },
    )
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrity.issues).toContainEqual(
      expect.objectContaining({ code: "missing-link", nodeId: "linked-list-node-1" }),
    )
    expect(integrity.issues[0].detail).toContain("missing node")
  })

  it("detects a head mismatch", () => {
    const state = {
      ...createLinkedListState({ initialValues: [1, 2, 3] }),
      headId: "linked-list-node-2",
    }
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrityCodes(state)).toEqual(["head-mismatch"])
  })

  it("detects a tail mismatch", () => {
    const state = {
      ...createLinkedListState({ initialValues: [1, 2, 3] }),
      tailId: "linked-list-node-2",
    }
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrityCodes(state)).toEqual(["tail-mismatch"])
  })

  it("rejects an empty list that still points at a head or tail", () => {
    const state = {
      ...createLinkedListState(),
      headId: "linked-list-node-1",
      tailId: "linked-list-node-1",
    }
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrityCodes(state)).toEqual(["head-mismatch", "tail-mismatch"])
  })

  it("detects duplicate node ids", () => {
    const state: LinkedListState = {
      nodes: [
        {
          id: "linked-list-node-1",
          value: 1,
          address: "0x1000",
          prevId: null,
          nextId: "linked-list-node-1",
        },
        {
          id: "linked-list-node-1",
          value: 2,
          address: "0x1010",
          prevId: "linked-list-node-1",
          nextId: null,
        },
      ],
      headId: "linked-list-node-1",
      tailId: "linked-list-node-1",
      nextNodeId: 2,
      nextAddress: 0x1020,
      nextFrameId: 0,
    }
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrityCodes(state)).toEqual(["duplicate-id"])
    expect(integrity.issues[0].detail).toContain("2 times")
  })

  it("detects duplicate pseudo-memory addresses", () => {
    const base = createLinkedListState({ initialValues: [1, 2, 3] })
    const state = patchNode(base, "linked-list-node-3", { address: base.nodes[1].address })
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("broken")
    expect(integrityCodes(state)).toEqual(["duplicate-address"])
  })

  it("detects a next-link cycle", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-3",
      {
        nextId: "linked-list-node-1",
      },
    )
    const integrity = checkLinkedListIntegrity(state)
    const cycle = integrity.issues.find((issue) => issue.code === "cycle")

    expect(integrity.status).toBe("cycle")
    expect(integrity.issues).toContainEqual(
      expect.objectContaining({ code: "next-mismatch", nodeId: "linked-list-node-3" }),
    )
    expect(cycle?.detail).toContain(
      '"linked-list-node-1" → "linked-list-node-2" → "linked-list-node-3" → "linked-list-node-1"',
    )
  })

  it("detects a prev-link cycle", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-1",
      {
        prevId: "linked-list-node-3",
      },
    )
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("cycle")
    expect(integrity.issues).toContainEqual(expect.objectContaining({ code: "cycle" }))
  })

  it("detects a cycle in a disconnected tail", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2, 3, 4] }),
      "linked-list-node-4",
      { nextId: "linked-list-node-4" },
    )
    const integrity = checkLinkedListIntegrity(state)

    expect(integrity.status).toBe("cycle")
    expect(integrity.issues).toContainEqual(
      expect.objectContaining({ code: "cycle", nodeId: "linked-list-node-4" }),
    )
  })
})

describe("linkedListLinks", () => {
  it("builds stable edge ids for both pointer directions", () => {
    expect(linkedListEdgeId("linked-list-node-2", "next")).toBe("linked-list-node-2:next")
    expect(linkedListEdgeId("linked-list-node-2", "prev")).toBe("linked-list-node-2:prev")
  })

  it("enumerates next and prev pointers in visual order", () => {
    const state = createLinkedListState({ initialValues: [12, 7, 24] })

    expect(linkedListLinks(state)).toEqual([
      {
        id: "linked-list-node-1:next",
        nodeId: "linked-list-node-1",
        targetId: "linked-list-node-2",
        direction: "next",
      },
      {
        id: "linked-list-node-2:next",
        nodeId: "linked-list-node-2",
        targetId: "linked-list-node-3",
        direction: "next",
      },
      {
        id: "linked-list-node-2:prev",
        nodeId: "linked-list-node-2",
        targetId: "linked-list-node-1",
        direction: "prev",
      },
      {
        id: "linked-list-node-3:prev",
        nodeId: "linked-list-node-3",
        targetId: "linked-list-node-2",
        direction: "prev",
      },
    ])
  })

  it("returns no links for an empty list", () => {
    expect(linkedListLinks(createLinkedListState())).toEqual([])
  })

  it("keeps pointers to missing nodes so broken links can render", () => {
    const state = patchNode(
      createLinkedListState({ initialValues: [1, 2] }),
      "linked-list-node-1",
      { nextId: "linked-list-node-404" },
    )

    expect(linkedListLinks(state)).toContainEqual(
      expect.objectContaining({
        nodeId: "linked-list-node-1",
        targetId: "linked-list-node-404",
        direction: "next",
      }),
    )
  })
})

function finalState(frames: readonly LinkedListFrame[]): LinkedListState {
  return frames[frames.length - 1].state
}

function nodeSummary(
  state: LinkedListState,
): Array<[string, number, string | null, string | null]> {
  return state.nodes.map((node) => [node.id, node.value, node.prevId, node.nextId])
}

function structuralSnapshot(state: LinkedListState) {
  return {
    nodes: state.nodes.map((node) => ({ ...node })),
    headId: state.headId,
    tailId: state.tailId,
    nextNodeId: state.nextNodeId,
    nextAddress: state.nextAddress,
  }
}

describe("linked list trace frames", () => {
  it("creates a genuine initial frame without consuming structural counters", () => {
    const initial = createLinkedListState({ initialValues: [12, 7, 24] })
    const frame = createLinkedListInitialFrame(initial)

    expect(frame.id).toBe("linked-list-frame-0")
    expect(frame.operation).toBe("initial")
    expect(frame.phase).toBe("state")
    expect(frame.detail).toBe("Initial state before any operation.")
    expect(frame.feedback).toBe("neutral")
    expect(frame.highlights).toEqual([])
    expect(frame.boundary).toBe(true)
    expect(frame.state.nextFrameId).toBe(1)
    expect(frame.state.nextNodeId).toBe(initial.nextNodeId)
    expect(frame.state.nextAddress).toBe(initial.nextAddress)
    expect(frame.state.nodes).toEqual(initial.nodes)
    expect(initial.nextFrameId).toBe(0)
  })

  it("marks only the final frame of an operation as a boundary", () => {
    const initial = createLinkedListState({ initialValues: [12, 7] })
    const frames = prependLinkedList(initial, 5)

    expect(frames.map((frame) => frame.boundary)).toEqual([false, true])
    expect(traverseLinkedList(initial)[0].boundary).toBe(false)
  })
})

describe("prependLinkedList", () => {
  it("prepends a node and relinks the old head", () => {
    const state = createLinkedListState({ initialValues: [12, 7] })
    const frames = prependLinkedList(state, 5)
    const next = finalState(frames)

    expect(frames).toHaveLength(2)
    expect(frames.map((frame) => frame.id)).toEqual(["linked-list-frame-0", "linked-list-frame-1"])
    expect(frames.map((frame) => frame.phase)).toEqual(["link", "complete"])
    expect(frames[1].feedback).toBe("success")
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-3", 5, null, "linked-list-node-1"],
      ["linked-list-node-1", 12, "linked-list-node-3", "linked-list-node-2"],
      ["linked-list-node-2", 7, "linked-list-node-1", null],
    ])
    expect(next.headId).toBe("linked-list-node-3")
    expect(next.tailId).toBe("linked-list-node-2")
    expect(next.nodes[0].address).toBe("0x1020")
    expect(next.nextNodeId).toBe(4)
    expect(next.nextAddress).toBe(0x1030)
    expect(next.nextFrameId).toBe(2)
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("highlights the new node and both rewired pointers", () => {
    const state = createLinkedListState({ initialValues: [12, 7] })
    const frames = prependLinkedList(state, 5)

    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-3",
      role: "insert",
    })
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-3:next",
      role: "insert",
    })
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-1:prev",
      role: "insert",
    })
    expect(frames[1].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-3",
      role: "active",
    })
  })

  it("prepends into an empty list", () => {
    const next = finalState(prependLinkedList(createLinkedListState(), 5))

    expect(nodeSummary(next)).toEqual([["linked-list-node-1", 5, null, null]])
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-1")
    expect(next.nextAddress).toBe(0x1010)
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })
})

describe("appendLinkedList", () => {
  it("appends a node and relinks the old tail", () => {
    const state = createLinkedListState({ initialValues: [12, 7] })
    const frames = appendLinkedList(state, 24)
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["link", "complete"])
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 12, null, "linked-list-node-2"],
      ["linked-list-node-2", 7, "linked-list-node-1", "linked-list-node-3"],
      ["linked-list-node-3", 24, "linked-list-node-2", null],
    ])
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-3")
    expect(next.nodes[2].address).toBe("0x1020")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("highlights the new node and both rewired pointers", () => {
    const frames = appendLinkedList(createLinkedListState({ initialValues: [12, 7] }), 24)

    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-2:next",
      role: "insert",
    })
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-3:prev",
      role: "insert",
    })
  })

  it("appends into an empty list", () => {
    const next = finalState(appendLinkedList(createLinkedListState(), 24))

    expect(nodeSummary(next)).toEqual([["linked-list-node-1", 24, null, null]])
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-1")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })
})

describe("insertLinkedListAfter", () => {
  it("inserts after a middle node and rewires both neighbors", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = insertLinkedListAfter(state, "linked-list-node-2", 9)
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["locate", "link", "complete"])
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 1, null, "linked-list-node-2"],
      ["linked-list-node-2", 2, "linked-list-node-1", "linked-list-node-4"],
      ["linked-list-node-4", 9, "linked-list-node-2", "linked-list-node-3"],
      ["linked-list-node-3", 3, "linked-list-node-4", null],
    ])
    expect(next.tailId).toBe("linked-list-node-3")
    expect(next.nodes[2].address).toBe("0x1030")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("inserts after the tail and moves the tail", () => {
    const frames = insertLinkedListAfter(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-3",
      9,
    )
    const next = finalState(frames)

    expect(next.nodes.map((node) => node.value)).toEqual([1, 2, 3, 9])
    expect(next.tailId).toBe("linked-list-node-4")
    expect(next.nodes[3].nextId).toBeNull()
    expect(frames[1].detail).toContain("move the tail")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("highlights the located target and the four rewired pointers", () => {
    const frames = insertLinkedListAfter(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
      9,
    )

    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "source",
    })

    for (const id of [
      "linked-list-node-4:prev",
      "linked-list-node-4:next",
      "linked-list-node-2:next",
      "linked-list-node-3:prev",
    ]) {
      expect(frames[1].highlights).toContainEqual({
        target: "edge",
        id,
        role: "insert",
      })
    }
  })

  it("reports a missing target without changing the list", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const frames = insertLinkedListAfter(state, "linked-list-node-404", 9)

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "missing", feedback: "error" })
    expect(frames[0].detail).toContain("not in the list")
    expect(frames[0].state.nodes).toBe(state.nodes)
  })
})

describe("insertLinkedListBefore", () => {
  it("inserts before a middle node and rewires both neighbors", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = insertLinkedListBefore(state, "linked-list-node-2", 9)
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["locate", "link", "complete"])
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 1, null, "linked-list-node-4"],
      ["linked-list-node-4", 9, "linked-list-node-1", "linked-list-node-2"],
      ["linked-list-node-2", 2, "linked-list-node-4", "linked-list-node-3"],
      ["linked-list-node-3", 3, "linked-list-node-2", null],
    ])
    expect(next.headId).toBe("linked-list-node-1")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("inserts before the head and moves the head", () => {
    const frames = insertLinkedListBefore(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-1",
      9,
    )
    const next = finalState(frames)

    expect(next.nodes.map((node) => node.value)).toEqual([9, 1, 2, 3])
    expect(next.headId).toBe("linked-list-node-4")
    expect(next.nodes[0].prevId).toBeNull()
    expect(frames[1].detail).toContain("move the head")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("highlights the located target and the four rewired pointers", () => {
    const frames = insertLinkedListBefore(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
      9,
    )

    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "source",
    })

    for (const id of [
      "linked-list-node-4:prev",
      "linked-list-node-4:next",
      "linked-list-node-2:prev",
      "linked-list-node-1:next",
    ]) {
      expect(frames[1].highlights).toContainEqual({
        target: "edge",
        id,
        role: "insert",
      })
    }
  })

  it("reports a missing target without changing the list", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const frames = insertLinkedListBefore(state, "linked-list-node-404", 9)

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "missing", feedback: "error" })
    expect(frames[0].state.nodes).toBe(state.nodes)
  })
})

describe("removeLinkedListNode", () => {
  it("removes a middle node and connects its neighbors", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = removeLinkedListNode(state, "linked-list-node-2")
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["locate", "unlink", "complete"])
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 1, null, "linked-list-node-3"],
      ["linked-list-node-3", 3, "linked-list-node-1", null],
    ])
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-3")
    expect(frames[1].detail).toBe("Connect 1 directly to 3.")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("removes the head and moves the head pointer", () => {
    const frames = removeLinkedListNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-1",
    )
    const next = finalState(frames)

    expect(next.nodes.map((node) => node.value)).toEqual([2, 3])
    expect(next.headId).toBe("linked-list-node-2")
    expect(next.nodes[0].prevId).toBeNull()
    expect(frames[1].detail).toBe("Move the head to 2.")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("removes the tail and moves the tail pointer", () => {
    const frames = removeLinkedListNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-3",
    )
    const next = finalState(frames)

    expect(next.nodes.map((node) => node.value)).toEqual([1, 2])
    expect(next.tailId).toBe("linked-list-node-2")
    expect(next.nodes[1].nextId).toBeNull()
    expect(frames[1].detail).toBe("Move the tail to 2.")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("removes the only node and clears head and tail", () => {
    const frames = removeLinkedListNode(
      createLinkedListState({ initialValues: [1] }),
      "linked-list-node-1",
    )
    const next = finalState(frames)

    expect(next.nodes).toEqual([])
    expect(next.headId).toBeNull()
    expect(next.tailId).toBeNull()
    expect(frames[1].detail).toBe("Release the only node; the list becomes empty.")
    expect(frames[2].detail).toBe("Removed 1; the list is empty.")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("highlights the removed node and the relinked pointers", () => {
    const frames = removeLinkedListNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
    )

    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "remove",
    })
    expect(frames[1].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-1:next",
      role: "insert",
    })
    expect(frames[1].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-3:prev",
      role: "insert",
    })
  })

  it("reports a missing target without changing the list", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const frames = removeLinkedListNode(state, "linked-list-node-404")

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "missing", feedback: "error" })
    expect(frames[0].state.nodes).toBe(state.nodes)
  })
})

describe("traverseLinkedList", () => {
  it("visits every node from head to tail", () => {
    const state = createLinkedListState({ initialValues: [12, 7, 24] })
    const frames = traverseLinkedList(state)

    expect(frames.map((frame) => frame.phase)).toEqual(["start", "visit", "visit", "complete"])
    expect(frames.map((frame) => frame.detail)).toEqual([
      "Visit 12; node 1 of 3.",
      "Visit 7; node 2 of 3.",
      "Visit 24; node 3 of 3.",
      "Traversal visited all 3 nodes and reached the tail.",
    ])
    expect(frames[3].feedback).toBe("success")
    expect(frames.map((frame) => frame.id)).toEqual([
      "linked-list-frame-0",
      "linked-list-frame-1",
      "linked-list-frame-2",
      "linked-list-frame-3",
    ])
    expect(finalState(frames).nextFrameId).toBe(4)
  })

  it("highlights the active node and the outgoing next pointer", () => {
    const frames = traverseLinkedList(createLinkedListState({ initialValues: [12, 7] }))

    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-1",
      role: "active",
    })
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-1:next",
      role: "pointer",
    })
    expect(frames[1].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "active",
    })
    expect(frames[1].highlights).not.toContainEqual(expect.objectContaining({ target: "edge" }))
  })

  it("warns when the list is empty", () => {
    const frames = traverseLinkedList(createLinkedListState())

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "empty", feedback: "warning" })
    expect(frames[0].detail).toBe("Cannot traverse an empty list.")
  })
})

describe("sequential linked list operations", () => {
  it("continues frame ids across operations", () => {
    const appended = appendLinkedList(createLinkedListState({ initialValues: [1] }), 2)
    const afterAppend = finalState(appended)
    const prepended = prependLinkedList(afterAppend, 3)

    expect(prepended.map((frame) => frame.id)).toEqual([
      "linked-list-frame-2",
      "linked-list-frame-3",
    ])
    expect(finalState(prepended).nextFrameId).toBe(4)
  })

  it("never reuses node ids or addresses after a removal", () => {
    const removed = removeLinkedListNode(
      createLinkedListState({ initialValues: [1, 2, 3] }),
      "linked-list-node-2",
    )
    const afterRemove = finalState(removed)
    const appended = appendLinkedList(afterRemove, 4)
    const next = finalState(appended)

    expect(next.nodes.map((node) => node.id)).toEqual([
      "linked-list-node-1",
      "linked-list-node-3",
      "linked-list-node-4",
    ])
    expect(next.nodes[2].address).toBe("0x1030")
    expect(next.nextNodeId).toBe(5)
    expect(next.nextAddress).toBe(0x1040)
  })

  it("keeps integrity intact through a mixed sequence", () => {
    let state = createLinkedListState({ initialValues: [1, 2, 3] })

    state = finalState(prependLinkedList(state, 0))
    state = finalState(appendLinkedList(state, 4))
    state = finalState(insertLinkedListAfter(state, "linked-list-node-3", 9))
    state = finalState(insertLinkedListBefore(state, "linked-list-node-1", 7))
    state = finalState(removeLinkedListNode(state, "linked-list-node-2"))

    expect(state.nodes.map((node) => node.value)).toEqual([0, 7, 1, 3, 9, 4])
    expect(checkLinkedListIntegrity(state).status).toBe("ok")
  })
})

describe("detachLinkedListPointer", () => {
  it("detaches a next pointer and reports the broken link", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = detachLinkedListPointer(state, "linked-list-node-2", "next")
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["detach", "broken"])
    expect(frames.map((frame) => frame.id)).toEqual(["linked-list-frame-0", "linked-list-frame-1"])
    expect(frames.every((frame) => frame.feedback === "warning")).toBe(true)
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 1, null, "linked-list-node-2"],
      ["linked-list-node-2", 2, "linked-list-node-1", null],
      ["linked-list-node-3", 3, "linked-list-node-2", null],
    ])
    expect(checkLinkedListIntegrity(next).status).toBe("broken")
    expect(checkLinkedListIntegrity(next).issues.map((issue) => issue.code)).toEqual([
      "next-mismatch",
    ])
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-2:next",
      role: "remove",
    })
    expect(frames[0].detail).toContain("one-sided")
    expect(frames[1].detail).toBe("Detached 2.next; 1 pointer issue detected.")
    expect(next.nextFrameId).toBe(2)
  })

  it("detaches a prev pointer", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = detachLinkedListPointer(state, "linked-list-node-2", "prev")
    const next = finalState(frames)

    expect(next.nodes[1].prevId).toBeNull()
    expect(checkLinkedListIntegrity(next).status).toBe("broken")
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-2:prev",
      role: "remove",
    })
  })

  it("warns when the pointer is already null", () => {
    const state = createLinkedListState({ initialValues: [1] })
    const frames = detachLinkedListPointer(state, "linked-list-node-1", "next")

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "noop", feedback: "warning" })
    expect(frames[0].detail).toBe("The next pointer of 1 is already null.")
    expect(frames[0].state.nodes).toBe(state.nodes)
  })

  it("reports a missing node without changing the list", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const frames = detachLinkedListPointer(state, "linked-list-node-404", "next")

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "missing", feedback: "error" })
    expect(frames[0].detail).toContain("not in the list")
    expect(frames[0].state.nodes).toBe(state.nodes)
  })
})

describe("relinkLinkedListPointer", () => {
  it("relinks a detached pointer and restores integrity", () => {
    const broken = finalState(
      detachLinkedListPointer(
        createLinkedListState({ initialValues: [1, 2, 3] }),
        "linked-list-node-2",
        "next",
      ),
    )
    const frames = relinkLinkedListPointer(
      broken,
      "linked-list-node-2",
      "next",
      "linked-list-node-3",
    )
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["relink", "complete"])
    expect(frames[1].feedback).toBe("success")
    expect(frames[1].detail).toBe("Relinked 2.next to 3; integrity restored.")
    expect(nodeSummary(next)[1]).toEqual([
      "linked-list-node-2",
      2,
      "linked-list-node-1",
      "linked-list-node-3",
    ])
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "source",
    })
    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-3",
      role: "target",
    })
    expect(frames[1].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-2:next",
      role: "insert",
    })
  })

  it("keeps a warning when the relink leaves other issues", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = relinkLinkedListPointer(
      state,
      "linked-list-node-1",
      "next",
      "linked-list-node-3",
    )
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["relink", "warning"])
    expect(frames[1].feedback).toBe("warning")
    expect(frames[1].detail).toBe("Relinked 1.next to 3; 1 pointer issue still remains.")
    expect(next.nodes[0].nextId).toBe("linked-list-node-3")
    expect(checkLinkedListIntegrity(next).status).toBe("broken")
    expect(frames[0].highlights).toContainEqual({
      target: "edge",
      id: "linked-list-node-1:next",
      role: "remove",
    })
  })

  it("reports a missing source or target without changing the list", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const missingSource = relinkLinkedListPointer(
      state,
      "linked-list-node-404",
      "next",
      "linked-list-node-2",
    )
    const missingTarget = relinkLinkedListPointer(
      state,
      "linked-list-node-1",
      "next",
      "linked-list-node-404",
    )

    for (const frames of [missingSource, missingTarget]) {
      expect(frames).toHaveLength(1)
      expect(frames[0]).toMatchObject({ phase: "missing", feedback: "error" })
      expect(frames[0].detail).toContain("not in the list")
      expect(frames[0].state.nodes).toBe(state.nodes)
    }
  })

  it("warns when the pointer already points at the target", () => {
    const state = createLinkedListState({ initialValues: [1, 2] })
    const frames = relinkLinkedListPointer(
      state,
      "linked-list-node-1",
      "next",
      "linked-list-node-2",
    )

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "noop", feedback: "warning" })
    expect(frames[0].detail).toBe("1.next already points to 2.")
  })
})

describe("repairLinkedListLinks", () => {
  it("rebuilds every pointer from visual order", () => {
    const broken = finalState(
      detachLinkedListPointer(
        createLinkedListState({ initialValues: [1, 2, 3] }),
        "linked-list-node-2",
        "next",
      ),
    )
    const frames = repairLinkedListLinks(broken)
    const next = finalState(frames)

    expect(frames.map((frame) => frame.phase)).toEqual(["scan", "repair"])
    expect(frames[0].feedback).toBe("warning")
    expect(frames[1].feedback).toBe("success")
    expect(frames[0].detail).toBe("1 pointer issue found; rebuild links from visual order.")
    expect(frames[1].detail).toBe("Repaired 1 pointer issue; every node matches visual order.")
    expect(nodeSummary(next)).toEqual([
      ["linked-list-node-1", 1, null, "linked-list-node-2"],
      ["linked-list-node-2", 2, "linked-list-node-1", "linked-list-node-3"],
      ["linked-list-node-3", 3, "linked-list-node-2", null],
    ])
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-3")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "pointer",
    })
    expect(frames[0].highlights).toHaveLength(1)
    expect(frames[1].highlights).toEqual([])
  })

  it("repairs head and tail mismatches", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const broken: LinkedListState = {
      ...state,
      headId: "linked-list-node-2",
      tailId: "linked-list-node-1",
    }
    const frames = repairLinkedListLinks(broken)
    const next = finalState(frames)

    expect(frames[0].detail).toBe("2 pointer issues found; rebuild links from visual order.")
    expect(next.headId).toBe("linked-list-node-1")
    expect(next.tailId).toBe("linked-list-node-3")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("reports when links are already intact", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const frames = repairLinkedListLinks(state)

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "noop", feedback: "warning" })
    expect(frames[0].detail).toBe("Every pointer already matches visual order.")
    expect(frames[0].state.nodes).toBe(state.nodes)
  })
})

describe("sequential pointer surgery", () => {
  it("continues frame ids across detach and relink", () => {
    const state = createLinkedListState({ initialValues: [1, 2, 3] })
    const detached = detachLinkedListPointer(state, "linked-list-node-2", "next")
    const broken = finalState(detached)
    const relinked = relinkLinkedListPointer(
      broken,
      "linked-list-node-2",
      "next",
      "linked-list-node-3",
    )

    expect(relinked.map((frame) => frame.id)).toEqual([
      "linked-list-frame-2",
      "linked-list-frame-3",
    ])
    expect(finalState(relinked).nextFrameId).toBe(4)
    expect(checkLinkedListIntegrity(finalState(relinked)).status).toBe("ok")
  })
})

describe("traverseLinkedList termination diagnostics", () => {
  const base = () => createLinkedListState({ initialValues: [1, 2, 3] })

  it.each([
    {
      name: "the tail points at the head",
      state: patchNode(base(), "linked-list-node-3", { nextId: "linked-list-node-1" }),
      nodeId: "linked-list-node-1",
      visits: "visited 3 of 3 nodes",
    },
    {
      name: "the tail points at the second node",
      state: patchNode(base(), "linked-list-node-3", { nextId: "linked-list-node-2" }),
      nodeId: "linked-list-node-2",
      visits: "visited 3 of 3 nodes",
    },
    {
      name: "a reachable self-cycle exists",
      state: patchNode(base(), "linked-list-node-2", { nextId: "linked-list-node-2" }),
      nodeId: "linked-list-node-2",
      visits: "visited 2 of 3 nodes",
    },
  ])("reports a cycle when $name", ({ state, nodeId, visits }) => {
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.phase).toBe("complete")
    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain(`cycle at "${nodeId}"`)
    expect(terminal.detail).toContain(visits)
    expect(frames.length).toBeLessThanOrEqual(state.nodes.length + 1)
  })

  it.each([
    {
      name: "the last next pointer is dangling",
      state: patchNode(base(), "linked-list-node-3", { nextId: "linked-list-node-404" }),
      value: 3,
    },
    {
      name: "an earlier next pointer is dangling",
      state: patchNode(base(), "linked-list-node-1", { nextId: "linked-list-node-404" }),
      value: 1,
    },
  ])("reports a missing pointer target when $name", ({ state, value }) => {
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.phase).toBe("complete")
    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain(`stopped at ${value}`)
    expect(terminal.detail).toContain('references missing node "linked-list-node-404"')
    expect(terminal.detail).not.toContain("visited all")
    expect(frames.length).toBeLessThanOrEqual(state.nodes.length + 1)
  })

  it("reports incomplete traversal when disconnected nodes are unreachable", () => {
    const state = patchNode(base(), "linked-list-node-1", { nextId: null })
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain("after visiting 1 of 3 nodes")
    expect(terminal.detail).not.toContain("visited all")
    expect(frames.length).toBeLessThanOrEqual(state.nodes.length + 1)
  })

  it.each([
    {
      name: "the head is null",
      state: { ...base(), headId: null },
      head: "null",
    },
    {
      name: "the head references a missing node",
      state: { ...base(), headId: "linked-list-node-404" },
      head: '"linked-list-node-404"',
    },
  ])("reports an invalid starting head when $name", ({ state, head }) => {
    const frames = traverseLinkedList(state)

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "complete", feedback: "warning" })
    expect(frames[0].detail).toContain(`from head ${head}`)
    expect(frames[0].detail).toContain("declared head is not in the list")
    expect(frames[0].detail).not.toContain("visited all")
  })

  it("walks from an incorrect existing head instead of visual order", () => {
    const state = { ...base(), headId: "linked-list-node-2" }
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain("after visiting 2 of 3 nodes")
    expect(terminal.detail).toContain("Head should be")
    expect(terminal.detail).not.toContain("visited all")
    expect(frames.map((frame) => frame.phase)).toEqual(["start", "visit", "complete"])
    expect(frames[0].highlights).toContainEqual({
      target: "node",
      id: "linked-list-node-2",
      role: "active",
    })
  })

  it.each([
    {
      name: "the tail is null",
      state: { ...base(), tailId: null },
      tail: "null",
    },
    {
      name: "the tail references a missing node",
      state: { ...base(), tailId: "linked-list-node-404" },
      tail: '"linked-list-node-404"',
    },
    {
      name: "the tail references the wrong existing node",
      state: { ...base(), tailId: "linked-list-node-2" },
      tail: '"linked-list-node-2"',
    },
  ])("reports an invalid declared tail when $name", ({ state, tail }) => {
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain(`declared tail is ${tail}`)
    expect(terminal.detail).not.toContain("visited all")
  })

  it.each([
    {
      name: "a backward-link mismatch",
      state: patchNode(base(), "linked-list-node-2", { prevId: null }),
    },
    {
      name: "a duplicate address",
      state: (() => {
        const state = base()

        return patchNode(state, "linked-list-node-3", { address: state.nodes[1].address })
      })(),
    },
  ])(
    "does not report success when forward traversal is complete but $name remains",
    ({ state }) => {
      const frames = traverseLinkedList(state)
      const terminal = frames[frames.length - 1]

      expect(terminal.phase).toBe("complete")
      expect(terminal.feedback).toBe("warning")
      expect(terminal.detail).toContain("but the list is still broken")
      expect(terminal.detail).not.toContain("visited all")
      expect(frames.length).toBe(state.nodes.length + 1)
    },
  )

  it("does not report success when node identities are duplicated", () => {
    const state: LinkedListState = {
      nodes: [
        {
          id: "linked-list-node-1",
          value: 1,
          address: "0x1000",
          prevId: null,
          nextId: "linked-list-node-1",
        },
        {
          id: "linked-list-node-1",
          value: 2,
          address: "0x1010",
          prevId: "linked-list-node-1",
          nextId: null,
        },
      ],
      headId: "linked-list-node-1",
      tailId: "linked-list-node-1",
      nextNodeId: 2,
      nextAddress: 0x1020,
      nextFrameId: 0,
    }
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain("after visiting 1 of 2 nodes")
    expect(terminal.detail).toContain("appears 2 times")
    expect(terminal.detail).not.toContain("visited all")
    expect(frames.length).toBeLessThanOrEqual(state.nodes.length + 1)
  })

  it("traverses a valid single node", () => {
    const frames = traverseLinkedList(createLinkedListState({ initialValues: [5] }))

    expect(frames.map((frame) => frame.phase)).toEqual(["start", "complete"])
    expect(frames[1].feedback).toBe("success")
    expect(frames[1].detail).toBe("Traversal visited all 1 nodes and reached the tail.")
  })

  it("reports a single-node self-cycle", () => {
    const state = patchNode(createLinkedListState({ initialValues: [5] }), "linked-list-node-1", {
      nextId: "linked-list-node-1",
    })
    const frames = traverseLinkedList(state)
    const terminal = frames[frames.length - 1]

    expect(terminal.feedback).toBe("warning")
    expect(terminal.detail).toContain('cycle at "linked-list-node-1"')
    expect(terminal.detail).toContain("visited 1 of 1 nodes")
    expect(frames.length).toBeLessThanOrEqual(state.nodes.length + 1)
  })

  it("reports malformed endpoint metadata on an empty list", () => {
    const state = {
      ...createLinkedListState(),
      headId: "linked-list-node-1",
      tailId: "linked-list-node-1",
    }
    const frames = traverseLinkedList(state)

    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ phase: "invalid", feedback: "warning" })
    expect(frames[0].detail).toContain("invalid endpoints")
    expect(frames[0].detail).not.toBe("Cannot traverse an empty list.")
  })
})

describe("structural mutation integrity guard", () => {
  const brokenList = () =>
    finalState(
      detachLinkedListPointer(
        createLinkedListState({ initialValues: [1, 2, 3] }),
        "linked-list-node-2",
        "next",
      ),
    )

  const cyclicList = () =>
    patchNode(createLinkedListState({ initialValues: [1, 2, 3] }), "linked-list-node-3", {
      nextId: "linked-list-node-1",
    })

  const mutations = [
    {
      name: "prepend",
      operation: "prepend",
      run: (state: LinkedListState) => prependLinkedList(state, 99),
    },
    {
      name: "append",
      operation: "append",
      run: (state: LinkedListState) => appendLinkedList(state, 99),
    },
    {
      name: "insert before",
      operation: "insert-before",
      run: (state: LinkedListState) => insertLinkedListBefore(state, "linked-list-node-2", 99),
    },
    {
      name: "insert after",
      operation: "insert-after",
      run: (state: LinkedListState) => insertLinkedListAfter(state, "linked-list-node-2", 99),
    },
    {
      name: "remove",
      operation: "remove",
      run: (state: LinkedListState) => removeLinkedListNode(state, "linked-list-node-2"),
    },
  ]

  it.each(mutations)(
    "rejects $name on broken and cyclic lists without changing structural state",
    ({ operation, run }) => {
      for (const state of [brokenList(), cyclicList()]) {
        const before = structuralSnapshot(state)
        const nextFrameId = state.nextFrameId
        const frames = run(state)

        expect(frames).toHaveLength(1)
        const [rejected] = frames
        expect(rejected.operation).toBe(operation)
        expect(rejected.phase).toBe("rejected")
        expect(rejected.feedback).toBe("error")
        expect(rejected.detail).toContain(`Cannot perform "${operation}"`)
        expect(rejected.detail).toContain("must be repaired before structural changes")
        expect(rejected.state.nodes).toBe(state.nodes)
        expect(rejected.state.headId).toBe(state.headId)
        expect(rejected.state.tailId).toBe(state.tailId)
        expect(rejected.state.nextNodeId).toBe(state.nextNodeId)
        expect(rejected.state.nextAddress).toBe(state.nextAddress)
        expect(rejected.state.nextFrameId).toBe(nextFrameId + 1)
        expect(rejected.boundary).toBe(true)
        expect(state.nextFrameId).toBe(nextFrameId)
        expect(structuralSnapshot(state)).toEqual(before)
        expect(structuralSnapshot(rejected.state)).toEqual(before)
      }
    },
  )

  it("rejects the detached-next insertion reproduction without allocating", () => {
    const original = createLinkedListState({ initialValues: [1, 2, 3] })
    const broken = finalState(detachLinkedListPointer(original, "linked-list-node-1", "next"))
    const nextFrameId = broken.nextFrameId
    const frames = insertLinkedListAfter(broken, "linked-list-node-1", 9)
    const [rejected] = frames

    expect(frames).toHaveLength(1)
    expect(rejected).toMatchObject({ phase: "rejected", feedback: "error" })
    expect(rejected.state.nodes.map((node) => node.value)).toEqual([1, 2, 3])
    expect(rejected.state.tailId).toBe("linked-list-node-3")
    expect(rejected.state.nextNodeId).toBe(broken.nextNodeId)
    expect(rejected.state.nextAddress).toBe(broken.nextAddress)
    expect(rejected.state.nextFrameId).toBe(nextFrameId + 1)
    expect(broken.nextFrameId).toBe(nextFrameId)
    expect(rejected.state.nodes).toBe(broken.nodes)
  })

  it("restores insertion after a successful repair", () => {
    const broken = finalState(
      detachLinkedListPointer(
        createLinkedListState({ initialValues: [1, 2, 3] }),
        "linked-list-node-1",
        "next",
      ),
    )
    const repaired = finalState(repairLinkedListLinks(broken))

    expect(checkLinkedListIntegrity(repaired).status).toBe("ok")

    const frames = insertLinkedListAfter(repaired, "linked-list-node-1", 9)
    const next = finalState(frames)

    expect(next.nodes.map((node) => node.value)).toEqual([1, 9, 2, 3])
    expect(next.tailId).toBe("linked-list-node-3")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
    expect(frames[frames.length - 1].feedback).toBe("success")
  })

  it.each(mutations)("allows $name after repair", ({ run }) => {
    const repaired = finalState(repairLinkedListLinks(brokenList()))

    expect(checkLinkedListIntegrity(repaired).status).toBe("ok")

    const frames = run(repaired)
    const next = finalState(frames)

    expect(frames[frames.length - 1].feedback).toBe("success")
    expect(checkLinkedListIntegrity(next).status).toBe("ok")
  })

  it("keeps diagnostic traversal and relink available on an invalid list", () => {
    const broken = brokenList()
    const traversal = traverseLinkedList(broken)

    expect(traversal[traversal.length - 1].feedback).toBe("warning")
    expect(traversal.length).toBeLessThanOrEqual(broken.nodes.length + 1)

    const relinked = relinkLinkedListPointer(
      broken,
      "linked-list-node-2",
      "next",
      "linked-list-node-3",
    )

    expect(checkLinkedListIntegrity(finalState(relinked)).status).toBe("ok")
  })
})
