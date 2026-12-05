import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useTracePlayer } from "@/hooks/use-trace-player"
import type { TraceFrame } from "@/lib/structures/types"

function frame(id: string, boundary = false): TraceFrame<string> {
  return {
    id,
    state: id,
    operation: "test",
    phase: id,
    detail: `Frame ${id}`,
    complexity: { time: "O(1)", space: "O(n)", note: "Test frame." },
    highlights: [],
    feedback: "neutral",
    boundary,
  }
}

const frames = [frame("a", true), frame("b"), frame("c", true)]

describe("useTracePlayer", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("starts at the first frame", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.frame?.id).toBe("a")
    expect(result.current.status).toBe("idle")
    expect(result.current.canStepBack).toBe(false)
    expect(result.current.canStepForward).toBe(true)
  })

  it("steps forward and backward", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.stepForward())

    expect(result.current.trace.cursor).toBe(1)
    expect(result.current.status).toBe("paused")

    act(() => result.current.stepBack())

    expect(result.current.trace.cursor).toBe(0)
  })

  it("advances through frames while playing", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.play())

    expect(result.current.status).toBe("playing")

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(result.current.trace.cursor).toBe(1)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(result.current.trace.cursor).toBe(2)
    expect(result.current.status).toBe("paused")
  })

  it("scales the playback interval with speed", () => {
    const { result } = renderHook(() =>
      useTracePlayer({
        initialFrames: frames,
        autoPlay: false,
        baseDelayMs: 100,
        initialSpeed: 2,
      }),
    )

    act(() => result.current.play())
    act(() => {
      vi.advanceTimersByTime(50)
    })

    expect(result.current.trace.cursor).toBe(1)
  })

  it("pauses without advancing", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.play())
    act(() => result.current.pause())

    expect(result.current.status).toBe("paused")

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(result.current.trace.cursor).toBe(0)
  })

  it("pauses when its panel becomes inactive", () => {
    const { result, rerender } = renderHook(
      ({ active }) =>
        useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100, active }),
      { initialProps: { active: true } },
    )

    act(() => result.current.play())
    rerender({ active: false })

    expect(result.current.status).toBe("paused")
    expect(result.current.isPlaying).toBe(false)

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(result.current.trace.cursor).toBe(0)
  })

  it("stays paused after its panel becomes active again", () => {
    const { result, rerender } = renderHook(
      ({ active }) =>
        useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100, active }),
      { initialProps: { active: true } },
    )

    act(() => result.current.play())
    rerender({ active: false })
    rerender({ active: true })

    expect(result.current.status).toBe("paused")

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(result.current.trace.cursor).toBe(0)
  })

  it("stays paused when the trace has a single frame", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: [frame("only", true)], autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.play())

    expect(result.current.status).toBe("paused")
    expect(result.current.isPlaying).toBe(false)
  })

  it("branches from the current frame and appends at the end when paused", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.selectFrame(2))
    act(() =>
      result.current.appendFrames(
        [frame("d"), frame("e", true)],
        result.current.dispatchAuthorization,
      ),
    )

    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "b", "c", "d", "e"])
    expect(result.current.trace.cursor).toBe(4)
    expect(result.current.status).toBe("paused")
  })

  it("starts playing from the first appended frame", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: true, baseDelayMs: 100 }),
    )

    act(() =>
      result.current.appendFrames(
        [frame("d"), frame("e", true)],
        result.current.dispatchAuthorization,
      ),
    )

    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "d", "e"])
    expect(result.current.trace.cursor).toBe(1)
    expect(result.current.status).toBe("playing")
  })

  it("accepts a dispatch only from the visible boundary frame", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    expect(result.current.canDispatch).toBe(true)

    act(() => result.current.selectFrame(1))

    expect(result.current.frame?.id).toBe("b")
    expect(result.current.canDispatch).toBe(false)

    let accepted = true

    act(() => {
      accepted = result.current.appendFrames(
        [frame("d", true)],
        result.current.dispatchAuthorization,
      )
    })

    expect(accepted).toBe(false)
    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "b", "c"])
    expect(result.current.trace.cursor).toBe(1)
  })

  it("rejects a dispatch generated from a stale source frame", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))
    const stale = result.current.dispatchAuthorization
    act(() => result.current.selectFrame(2))

    let accepted = true

    act(() => {
      accepted = result.current.appendFrames([frame("d", true)], stale)
    })

    expect(accepted).toBe(false)
    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "b", "c"])
    expect(result.current.status).toBe("paused")
  })

  it("rejects two rapid dispatches from the same render snapshot", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: [frame("initial", true)], autoPlay: false }),
    )

    const append = result.current.appendFrames
    const source = result.current.dispatchAuthorization
    let first = false
    let second = false

    act(() => {
      first = append([frame("op-1", true)], source)
      second = append([frame("op-2", true)], source)
    })

    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["initial", "op-1"])
  })

  it("accepts a legitimate dispatch after a rejected one", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))
    const stale = result.current.dispatchAuthorization

    act(() => result.current.selectFrame(2))

    let rejected = true
    let accepted = false

    act(() => {
      rejected = result.current.appendFrames([frame("d", true)], stale)
      accepted = result.current.appendFrames(
        [frame("d", true)],
        result.current.dispatchAuthorization,
      )
    })

    expect(rejected).toBe(false)
    expect(accepted).toBe(true)
    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "b", "c", "d"])
  })

  it("refuses dispatch while playing", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.play())

    expect(result.current.canDispatch).toBe(false)

    let accepted = true

    act(() => {
      accepted = result.current.appendFrames(
        [frame("d", true)],
        result.current.dispatchAuthorization,
      )
    })

    expect(accepted).toBe(false)
    expect(result.current.status).toBe("playing")
  })

  it("resets to the first frame", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.stepForward())
    act(() => result.current.reset())

    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.status).toBe("idle")
  })

  it("stops playback and preserves history when reset during playback", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.play())
    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(result.current.trace.cursor).toBe(1)

    act(() => result.current.reset())

    expect(result.current.status).toBe("idle")
    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["a", "b", "c"])

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(result.current.trace.cursor).toBe(0)
  })

  it("restarts from the beginning when playing at the end", () => {
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: frames, autoPlay: false, baseDelayMs: 100 }),
    )

    act(() => result.current.selectFrame(2))
    act(() => result.current.play())

    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.status).toBe("playing")
  })

  it("pauses when a frame is selected", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.play())
    act(() => result.current.selectFrame(2))

    expect(result.current.status).toBe("paused")
    expect(result.current.trace.cursor).toBe(2)
  })

  it("replaces and clears traces", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.replaceFrames([frame("x", true)]))

    expect(result.current.trace.frames.map((item) => item.id)).toEqual(["x"])
    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.status).toBe("idle")

    act(() => result.current.clear())

    expect(result.current.trace.frames).toEqual([])
    expect(result.current.trace.cursor).toBe(-1)
    expect(result.current.status).toBe("idle")
  })

  it("updates the playback speed", () => {
    const { result } = renderHook(() => useTracePlayer({ initialFrames: frames, autoPlay: false }))

    act(() => result.current.setSpeed(2))

    expect(result.current.speed).toBe(2)
  })
})
