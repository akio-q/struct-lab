import { StrictMode, useState } from "react"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  accessArray,
  appendArray,
  createArrayInitialFrame,
  createArrayState,
} from "@/components/structures/array/engine"
import { useTracePlayer } from "@/hooks/use-trace-player"

const initial = () => createArrayInitialFrame(createArrayState({ initialValues: [12, 7, 24] }))

function completePlayback(result: { current: { status: string } }) {
  for (let step = 0; step < 20; step += 1) {
    if (result.current.status !== "playing") return
    act(() => vi.advanceTimersByTime(100))
  }
  throw new Error("Automatic playback did not complete.")
}

describe("trace player corrective regressions", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("rejects an obsolete Array batch after branching reuses its source frame ID", () => {
    const start = initial()
    const { result } = renderHook(() => useTracePlayer({ initialFrames: [start], autoPlay: false }))
    act(() =>
      result.current.appendFrames(
        appendArray(start.state, 42),
        result.current.dispatchAuthorization,
      ),
    )
    const obsolete = result.current.frame!
    const authorization = result.current.dispatchAuthorization
    const batch = appendArray(obsolete.state, 99)
    act(() => result.current.reset())
    act(() =>
      result.current.appendFrames(
        appendArray(start.state, 77),
        result.current.dispatchAuthorization,
      ),
    )
    expect(result.current.frame!.id).toBe(obsolete.id)
    const before = result.current
    const savedState = structuredClone(before.frame!.state)
    let accepted = true
    act(() => {
      accepted = result.current.appendFrames(batch, authorization)
    })
    expect(accepted).toBe(false)
    expect(result.current.trace).toBe(before.trace)
    expect(result.current.status).toBe(before.status)
    expect(result.current.frame!.state).toEqual(savedState)
    expect(result.current.frame!.state.items.map((item) => item.value)).toEqual([12, 7, 24, 77])
  })

  it("rejects retained append and Play callbacks after deactivation", () => {
    const start = initial()
    const history = [start, ...appendArray(start.state, 42)]
    const { result, rerender } = renderHook(
      ({ active }) => useTracePlayer({ initialFrames: history, active, autoPlay: false }),
      { initialProps: { active: true }, wrapper: StrictMode },
    )
    const retained = result.current
    rerender({ active: false })
    const before = result.current
    let accepted = true
    act(() => {
      accepted = retained.appendFrames(
        accessArray(start.state, 0),
        result.current.dispatchAuthorization,
      )
    })
    expect(accepted).toBe(false)
    act(() => retained.play())
    expect(result.current.trace).toBe(before.trace)
    expect(result.current.status).toBe(before.status)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(["reset", "pause"] as const)(
    "%s then Play in one batch gives restarted playback a fresh full interval",
    (transition) => {
      const start = initial()
      const { result } = renderHook(
        () =>
          useTracePlayer({
            initialFrames: [start, ...appendArray(start.state, 42)],
            baseDelayMs: 700,
          }),
        { wrapper: StrictMode },
      )
      act(() => result.current.play())
      act(() => vi.advanceTimersByTime(600))
      act(() => {
        result.current[transition]()
        result.current.play()
      })
      expect(vi.getTimerCount()).toBe(1)
      act(() => vi.advanceTimersByTime(100))
      expect(result.current.trace.cursor).toBe(0)
      act(() => vi.advanceTimersByTime(599))
      expect(result.current.trace.cursor).toBe(0)
      act(() => vi.advanceTimersByTime(1))
      expect(result.current.trace.cursor).toBe(1)
      expect(vi.getTimerCount()).toBe(1)
    },
  )

  it.each([
    { autoPlay: true, single: false },
    { autoPlay: false, single: false },
    { autoPlay: true, single: true },
    { autoPlay: false, single: true },
  ])(
    "serializes real-engine rapid dispatch (autoplay=$autoPlay, single=$single) in Strict Mode",
    ({ autoPlay, single }) => {
      const start = initial()
      const { result } = renderHook(
        () => useTracePlayer({ initialFrames: [start], autoPlay, baseDelayMs: 100 }),
        { wrapper: StrictMode },
      )
      const rendered = result.current
      const batch = single ? accessArray(start.state, 0) : appendArray(start.state, 42)
      let first = false
      let second = true
      act(() => {
        first = rendered.appendFrames(batch, rendered.dispatchAuthorization)
        second = rendered.appendFrames(batch, rendered.dispatchAuthorization)
      })
      expect(first).toBe(true)
      expect(second).toBe(false)
      expect(result.current.trace.frames).toHaveLength(1 + batch.length)
      const before = result.current
      const savedState = structuredClone(before.frame!.state)
      act(() => expect(rendered.appendFrames(batch, rendered.dispatchAuthorization)).toBe(false))
      expect(result.current.trace).toBe(before.trace)
      expect(result.current.trace.cursor).toBe(before.trace.cursor)
      expect(result.current.status).toBe(before.status)
      expect(result.current.frame!.state).toEqual(savedState)
      expect(result.current.frame!.state.nextItemId).toBe(single ? 3 : 4)
      completePlayback(result)
      const fresh = result.current
      const next = appendArray(fresh.frame!.state, 99)
      act(() => expect(fresh.appendFrames(next, fresh.dispatchAuthorization)).toBe(true))
      completePlayback(result)
      expect(result.current.frame!.state.items.map((item) => item.value)).toEqual(
        single ? [12, 7, 24, 99] : [12, 7, 24, 42, 99],
      )
      expect(result.current.frame!.state.nextItemId).toBe(single ? 4 : 5)
      expect(result.current.frame!.state.nextFrameId).toBe(1 + batch.length + next.length)
      expect(new Set(result.current.trace.frames.map((frame) => frame.id)).size).toBe(
        result.current.trace.frames.length,
      )
      expect(start.state.nextFrameId).toBe(1)
      expect(start.state.nextItemId).toBe(3)
    },
  )

  it.each(["navigation", "playback", "replacement", "activity"] as const)(
    "retires captured authorization across %s even when the identical frame returns",
    (transition) => {
      const start = initial()
      const history = [start, ...appendArray(start.state, 42)]
      const { result, rerender } = renderHook(
        ({ active }) => useTracePlayer({ initialFrames: history, active, autoPlay: false }),
        { initialProps: { active: true }, wrapper: StrictMode },
      )
      const retained = result.current
      if (transition === "navigation")
        act(() => {
          result.current.selectFrame(2)
          result.current.selectFrame(0)
        })
      if (transition === "playback")
        act(() => {
          result.current.play()
          result.current.pause()
        })
      if (transition === "replacement") act(() => result.current.replaceFrames(history))
      if (transition === "activity") {
        rerender({ active: false })
        rerender({ active: true })
      }
      expect(result.current.frame).toBe(start)
      const before = result.current
      act(() =>
        expect(
          retained.appendFrames(appendArray(start.state, 77), retained.dispatchAuthorization),
        ).toBe(false),
      )
      expect(result.current.trace).toBe(before.trace)
      expect(result.current.status).toBe(before.status)
      expect(result.current.dispatchAuthorization).toBe(before.dispatchAuthorization)
      expect(result.current.frame!.state).toEqual(start.state)
      act(() =>
        expect(
          result.current.appendFrames(
            appendArray(start.state, 77),
            result.current.dispatchAuthorization,
          ),
        ).toBe(true),
      )
      expect(result.current.frame!.state.items.map((item) => item.value)).toEqual([12, 7, 24, 77])
    },
  )

  it("branches intentionally from a noninitial historical terminal boundary", () => {
    const start = initial()
    const first = appendArray(start.state, 42)
    const terminal = first[first.length - 1]
    const discarded = appendArray(terminal.state, 99)
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: [start, ...first, ...discarded], autoPlay: false }),
    )
    act(() => result.current.selectFrame(first.length))
    expect(result.current.frame).toBe(terminal)
    const branch = appendArray(terminal.state, 77)
    act(() =>
      expect(result.current.appendFrames(branch, result.current.dispatchAuthorization)).toBe(true),
    )
    expect(result.current.trace.frames).toEqual([start, ...first, ...branch])
    expect(result.current.frame!.state.items.map((item) => item.value)).toEqual([12, 7, 24, 42, 77])
    expect(new Set(result.current.trace.frames.map((frame) => frame.id)).size).toBe(
      result.current.trace.frames.length,
    )
  })

  it.each(["intermediate", "playing"] as const)(
    "refuses dispatch at %s without changing snapshots or counters",
    (restriction) => {
      const start = initial()
      const { result } = renderHook(() =>
        useTracePlayer({
          initialFrames: [start, ...appendArray(start.state, 42)],
          autoPlay: false,
        }),
      )
      act(() =>
        restriction === "intermediate" ? result.current.selectFrame(1) : result.current.play(),
      )
      const before = result.current
      const snapshot = structuredClone(before.frame!.state)
      act(() =>
        expect(
          result.current.appendFrames(
            appendArray(before.frame!.state, 77),
            before.dispatchAuthorization,
          ),
        ).toBe(false),
      )
      expect(result.current.trace).toBe(before.trace)
      expect(result.current.trace.cursor).toBe(before.trace.cursor)
      expect(result.current.status).toBe(before.status)
      expect(result.current.dispatchAuthorization).toBe(before.dispatchAuthorization)
      expect(result.current.frame!.state).toEqual(snapshot)
    },
  )

  it("a retained Play callback cannot start an inactive panel and reactivation stays paused", () => {
    const start = initial()
    const { result, rerender } = renderHook(
      ({ active }) =>
        useTracePlayer({ initialFrames: [start, ...appendArray(start.state, 42)], active }),
      { initialProps: { active: true }, wrapper: StrictMode },
    )
    const play = result.current.play
    act(() => play())
    rerender({ active: false })
    const before = result.current
    act(() => play())
    expect(result.current.status).toBe("paused")
    expect(result.current.trace).toBe(before.trace)
    expect(vi.getTimerCount()).toBe(0)
    rerender({ active: true })
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current.status).toBe("paused")
    expect(result.current.trace.cursor).toBe(0)
  })

  it("inactive inline frame observers do not repeatedly synchronize activity", () => {
    const start = initial()
    const { result, rerender } = renderHook(
      () => useTracePlayer({ initialFrames: [start], active: false, onFrameChange: () => {} }),
      { wrapper: StrictMode },
    )
    const source = result.current.dispatchAuthorization
    rerender()
    expect(result.current.dispatchAuthorization).toBe(source)
    expect(result.current.canDispatch).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("Reset while playing at cursor zero preserves history and prevents later advancement", () => {
    const start = initial()
    const { result } = renderHook(
      () => useTracePlayer({ initialFrames: [start, ...appendArray(start.state, 42)] }),
      { wrapper: StrictMode },
    )
    act(() => result.current.play())
    const history = result.current.trace.frames
    expect(result.current.trace.cursor).toBe(0)
    act(() => result.current.reset())
    expect(result.current.status).toBe("idle")
    expect(result.current.frame).toBe(start)
    expect(result.current.trace.frames).toBe(history)
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(1400))
    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.frame!.state.items.map((item) => item.value)).toEqual([12, 7, 24])
  })

  it("replacement and Play in one batch retire the old callback and schedule a fresh timer", () => {
    const start = initial()
    const { result } = renderHook(() =>
      useTracePlayer({ initialFrames: [start, ...appendArray(start.state, 42)] }),
    )
    const scheduled = vi.spyOn(window, "setTimeout")
    act(() => result.current.play())
    const obsolete = scheduled.mock.calls[0][0] as () => void
    act(() => vi.advanceTimersByTime(600))
    act(() => {
      result.current.replaceFrames([start, ...appendArray(start.state, 77)])
      result.current.play()
    })
    act(() => obsolete())
    expect(result.current.trace.cursor).toBe(0)
    act(() => vi.advanceTimersByTime(100))
    expect(result.current.trace.cursor).toBe(0)
    act(() => vi.advanceTimersByTime(600))
    expect(result.current.trace.cursor).toBe(1)
    expect(result.current.frame!.state.items.map((item) => item.value)).toEqual([12, 7, 24, 77])
    expect(vi.getTimerCount()).toBe(1)
    scheduled.mockRestore()
  })

  it("speed replacement, navigation and unmount leave no obsolete active timers", () => {
    const start = initial()
    const { result, unmount } = renderHook(
      () =>
        useTracePlayer({
          initialFrames: [start, ...appendArray(start.state, 42)],
          baseDelayMs: 100,
        }),
      { wrapper: StrictMode },
    )
    const scheduled = vi.spyOn(window, "setTimeout")
    act(() => result.current.play())
    const obsolete = scheduled.mock.calls[0][0] as () => void
    act(() => vi.advanceTimersByTime(60))
    act(() => result.current.setSpeed(2))
    act(() => obsolete())
    expect(result.current.trace.cursor).toBe(0)
    expect(vi.getTimerCount()).toBe(1)
    act(() => vi.advanceTimersByTime(49))
    expect(result.current.trace.cursor).toBe(0)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current.trace.cursor).toBe(1)
    act(() => result.current.selectFrame(0))
    expect(vi.getTimerCount()).toBe(0)
    act(() => result.current.play())
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    act(() => obsolete())
    scheduled.mockRestore()
  })

  it("notifies every visible snapshot in a batch so an absent selection cannot revive on ID reuse", () => {
    const start = initial()
    const history = [start, ...appendArray(start.state, 42)]
    const { result } = renderHook(
      () => {
        const [selection, setSelection] = useState("")
        const player = useTracePlayer({
          initialFrames: history,
          onFrameChange: (frame) =>
            setSelection((current) =>
              frame?.state.items.some((item) => item.id === current) ? current : "",
            ),
        })
        return { selection, setSelection, player }
      },
      { wrapper: StrictMode },
    )
    act(() => result.current.player.selectFrame(2))
    act(() => result.current.setSelection("array-item-3"))
    act(() => {
      result.current.player.play()
      result.current.player.pause()
      result.current.player.replaceFrames([start, ...appendArray(start.state, 77)])
      result.current.player.selectFrame(2)
    })
    expect(result.current.player.frame!.state.items[3].value).toBe(77)
    expect(result.current.selection).toBe("")
  })

  it.each([
    "play",
    "pause",
    "togglePlay",
    "stepForward",
    "stepBack",
    "reset",
    "selectFrame",
    "appendFrames",
    "replaceFrames",
    "clear",
    "setSpeed",
  ] as const)("retained %s is inert after unmount from paused and playing snapshots", (mutator) => {
    for (const playing of [false, true]) {
      const start = initial()
      const history = [start, ...appendArray(start.state, 42)]
      const observer = vi.fn()
      const { result, unmount } = renderHook(
        () => useTracePlayer({ initialFrames: history, onFrameChange: observer }),
        { wrapper: StrictMode },
      )
      // A middle cursor makes both step directions observable. Append uses an
      // initial boundary so its paused case is not refused merely for phase.
      act(() => result.current.selectFrame(mutator === "appendFrames" ? 0 : 1))
      if (playing) act(() => result.current.play())
      const retained = result.current
      const savedTrace = structuredClone(retained.trace)
      const savedAuthorization = { ...retained.dispatchAuthorization }
      const batch = accessArray(retained.frame!.state, 0)
      unmount()
      observer.mockClear()
      expect(vi.getTimerCount()).toBe(0)
      const schedule = vi.spyOn(window, "setTimeout")
      try {
        act(() => {
          switch (mutator) {
            case "selectFrame":
              retained.selectFrame(2)
              break
            case "appendFrames":
              expect(retained.appendFrames(batch, retained.dispatchAuthorization)).toBe(false)
              break
            case "replaceFrames":
              retained.replaceFrames([initial()])
              break
            case "setSpeed":
              retained.setSpeed(2)
              break
            default:
              retained[mutator]()
          }
        })
        act(() => vi.advanceTimersByTime(2100))
        expect(observer).not.toHaveBeenCalled()
        expect(schedule).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
        // Public snapshots must stay untouched. Private retired refs are not
        // exposed for tests; the production entry guards protect those too.
        expect(result.current).toBe(retained)
        expect(result.current.trace).toEqual(savedTrace)
        expect(result.current.dispatchAuthorization).toBe(retained.dispatchAuthorization)
        expect(result.current.dispatchAuthorization).toEqual(savedAuthorization)
        expect(result.current.status).toBe(retained.status)
        expect(result.current.speed).toBe(retained.speed)
      } finally {
        schedule.mockRestore()
      }
    }
  })

  it("all public mutators remain functional after Strict Mode setup and cleanup replay", () => {
    const start = initial()
    const history = [start, ...appendArray(start.state, 42)]
    const observer = vi.fn()
    const { result } = renderHook(
      () => useTracePlayer({ initialFrames: history, onFrameChange: observer, autoPlay: false }),
      { wrapper: StrictMode },
    )
    const retained = result.current
    act(() => retained.setSpeed(2))
    expect(result.current.speed).toBe(2)
    act(() => retained.play())
    expect(result.current.status).toBe("playing")
    act(() => vi.advanceTimersByTime(350))
    expect(result.current.trace.cursor).toBe(1)
    act(() => retained.pause())
    expect(result.current.status).toBe("paused")
    expect(vi.getTimerCount()).toBe(0)
    act(() => retained.stepBack())
    expect(result.current.trace.cursor).toBe(0)
    act(() => retained.stepForward())
    expect(result.current.trace.cursor).toBe(1)
    act(() => retained.selectFrame(2))
    expect(result.current.frame).toBe(history[2])
    act(() => retained.togglePlay())
    expect(result.current.trace.cursor).toBe(0)
    expect(result.current.status).toBe("playing")
    act(() => retained.togglePlay())
    expect(result.current.status).toBe("paused")
    act(() => retained.reset())
    expect(result.current.frame).toBe(start)
    expect(result.current.trace.frames).toEqual(history)
    const replacement = [start, ...appendArray(start.state, 77)]
    act(() => retained.replaceFrames(replacement))
    expect(result.current.trace.frames).toEqual(replacement)
    act(() => retained.clear())
    expect(result.current.trace.frames).toEqual([])
    act(() =>
      expect(retained.appendFrames([start], result.current.dispatchAuthorization)).toBe(true),
    )
    expect(result.current.frame).toBe(start)
    expect(observer).toHaveBeenLastCalledWith(start)
    expect(vi.getTimerCount()).toBe(0)
  })
})
