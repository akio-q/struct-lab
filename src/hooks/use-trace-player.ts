"use client"

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import {
  appendTraceFrames,
  canStepTraceBack,
  canStepTraceForward,
  createTrace,
  currentTraceFrame,
  isTraceOperationBoundary,
  resetTrace,
  selectTraceFrame,
  stepTraceBack,
  stepTraceForward,
} from "@/lib/structures/trace"
import type { PlaybackStatus, Speed, Trace, TraceFrame } from "@/lib/structures/types"

const DEFAULT_SPEED: Speed = 1
const DEFAULT_BASE_DELAY_MS = 700

export interface TracePlayerOptions<S> {
  initialFrames?: readonly TraceFrame<S>[]
  initialSpeed?: Speed
  active?: boolean
  autoPlay?: boolean
  baseDelayMs?: number
  /** Synchronous notification for every visible snapshot transition, even in one React batch. */
  onFrameChange?: (frame: TraceFrame<S> | null) => void
}

/** Opaque, player-owned authorization. Pass the rendered object unchanged. */
export interface TraceDispatchAuthorization<S> {
  readonly frame: TraceFrame<S> | null
  readonly revision: number
}

export interface TracePlayer<S> {
  trace: Trace<S>
  frame: TraceFrame<S> | null
  status: PlaybackStatus
  speed: Speed
  isPlaying: boolean
  canStepBack: boolean
  canStepForward: boolean
  /** True when the player will currently accept a new operation. */
  canDispatch: boolean
  dispatchAuthorization: TraceDispatchAuthorization<S>
  play: () => void
  pause: () => void
  togglePlay: () => void
  stepForward: () => void
  stepBack: () => void
  reset: () => void
  selectFrame: (index: number) => void
  /**
   * Appends atomically using the authorization captured with the source snapshot.
   * Navigation, playback/activity transitions and accepted operations retire it.
   * Rejection changes neither playback nor trace nor authorization.
   */
  appendFrames: (frames: readonly TraceFrame<S>[], source: TraceDispatchAuthorization<S>) => boolean
  replaceFrames: (frames: readonly TraceFrame<S>[]) => void
  clear: () => void
  setSpeed: (speed: Speed) => void
}

/**
 * Owns playback for one structure trace. The hook is deliberately headless:
 * engines produce frames, and the hook handles cursor movement, branching,
 * reset, speed, and pausing when its panel becomes inactive.
 *
 * Dispatch is synchronous and authoritative. A ref mirrors the committed trace
 * so two operations computed from the same render snapshot cannot both be
 * accepted; the second one sees the first one's committed frame and is refused.
 */
export function useTracePlayer<S>({
  initialFrames = [],
  initialSpeed = DEFAULT_SPEED,
  active = true,
  autoPlay = true,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  onFrameChange,
}: TracePlayerOptions<S> = {}): TracePlayer<S> {
  const [trace, setTrace] = useState<Trace<S>>(() => createTrace(initialFrames))
  const [status, setStatus] = useState<PlaybackStatus>("idle")
  const [speed, setSpeed] = useState<Speed>(initialSpeed)
  const [dispatchAuthorization, setDispatchAuthorization] = useState<TraceDispatchAuthorization<S>>(
    () => ({ frame: currentTraceFrame(trace), revision: 0 }),
  )

  // Synchronous mirrors of committed state. Every commit updates the mirror so
  // an event handler always validates against the newest accepted trace.
  const traceRef = useRef(trace)
  const statusRef = useRef(status)
  const authorizationRef = useRef(dispatchAuthorization)
  const optionsRef = useRef({ active, autoPlay, baseDelayMs, onFrameChange })
  const speedRef = useRef(initialSpeed)
  const mountedRef = useRef(true)
  const timerRef = useRef<number | null>(null)
  const timerEpoch = useRef(0)

  const retireAuthorization = useCallback(() => {
    const next = {
      frame: currentTraceFrame(traceRef.current),
      revision: authorizationRef.current.revision + 1,
    }
    authorizationRef.current = next
    setDispatchAuthorization(next)
  }, [])

  const commitTrace = useCallback(
    (next: Trace<S>) => {
      const previousFrame = currentTraceFrame(traceRef.current)
      traceRef.current = next
      setTrace(next)
      retireAuthorization()
      const nextFrame = currentTraceFrame(next)
      if (nextFrame !== previousFrame) {
        optionsRef.current.onFrameChange?.(nextFrame)
      }
    },
    [retireAuthorization],
  )

  const commitStatus = useCallback(
    (next: PlaybackStatus) => {
      statusRef.current = next
      setStatus(next)
      retireAuthorization()
    },
    [retireAuthorization],
  )

  const cancelTimer = useCallback(() => {
    timerEpoch.current += 1
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // Scheduling is imperative so pause/reset + play in one batch still replaces
  // the deadline, even when React's final cursor/status/count are unchanged.
  const schedulePlayback = useCallback(
    function schedulePlayback() {
      cancelTimer()
      const current = traceRef.current
      if (
        !mountedRef.current ||
        !optionsRef.current.active ||
        statusRef.current !== "playing" ||
        !canStepTraceForward(current)
      ) {
        return
      }
      const epoch = timerEpoch.current
      timerRef.current = window.setTimeout(() => {
        if (
          epoch !== timerEpoch.current ||
          !mountedRef.current ||
          !optionsRef.current.active ||
          statusRef.current !== "playing"
        ) {
          return
        }
        timerRef.current = null
        const next = stepTraceForward(traceRef.current)
        commitTrace(next)
        if (!canStepTraceForward(next)) {
          commitStatus("paused")
        } else {
          schedulePlayback()
        }
      }, optionsRef.current.baseDelayMs / speedRef.current)
    },
    [cancelTimer, commitStatus, commitTrace],
  )

  const frame = currentTraceFrame(trace)
  const canStepBack = canStepTraceBack(trace)
  const canStepForward = canStepTraceForward(trace)
  const isPlaying = status === "playing" && active && canStepForward
  const canDispatch =
    active && status !== "playing" && (frame === null || isTraceOperationBoundary(frame))

  const pause = useCallback(() => {
    if (!mountedRef.current) return
    cancelTimer()
    if (statusRef.current === "playing") {
      commitStatus("paused")
    } else {
      retireAuthorization()
    }
  }, [cancelTimer, commitStatus, retireAuthorization])

  const play = useCallback(() => {
    if (!mountedRef.current || !optionsRef.current.active) {
      return
    }

    const current = traceRef.current

    if (current.frames.length === 0) {
      return
    }

    const lastFrameIndex = current.frames.length - 1

    if (current.cursor >= lastFrameIndex) {
      commitTrace(current.cursor === 0 ? current : { ...current, cursor: 0 })
    }

    commitStatus(traceRef.current.frames.length > 1 ? "playing" : "paused")
    schedulePlayback()
  }, [commitStatus, commitTrace, schedulePlayback])

  const togglePlay = useCallback(() => {
    if (!mountedRef.current) return
    if (statusRef.current === "playing") {
      pause()
      return
    }

    play()
  }, [pause, play])

  const stepForward = useCallback(() => {
    if (!mountedRef.current) return
    cancelTimer()
    commitStatus("paused")
    commitTrace(stepTraceForward(traceRef.current))
  }, [cancelTimer, commitStatus, commitTrace])

  const stepBack = useCallback(() => {
    if (!mountedRef.current) return
    cancelTimer()
    commitStatus("paused")
    commitTrace(stepTraceBack(traceRef.current))
  }, [cancelTimer, commitStatus, commitTrace])

  const reset = useCallback(() => {
    if (!mountedRef.current) return
    cancelTimer()
    commitStatus("idle")
    commitTrace(resetTrace(traceRef.current))
  }, [cancelTimer, commitStatus, commitTrace])

  const selectFrame = useCallback(
    (index: number) => {
      if (!mountedRef.current) return
      cancelTimer()
      commitStatus("paused")
      commitTrace(selectTraceFrame(traceRef.current, index))
    },
    [cancelTimer, commitStatus, commitTrace],
  )

  const appendFrames = useCallback(
    (frames: readonly TraceFrame<S>[], source: TraceDispatchAuthorization<S>): boolean => {
      if (frames.length === 0) {
        return false
      }

      const current = traceRef.current

      if (!mountedRef.current || !optionsRef.current.active || statusRef.current === "playing") {
        return false
      }

      const currentFrame = currentTraceFrame(current)

      // Object identity plus the retired revision prevents ABA across branching,
      // navigation away/back, playback transitions and activity changes.
      if (source !== authorizationRef.current || source.frame !== currentFrame) {
        return false
      }

      if (currentFrame !== null && !isTraceOperationBoundary(currentFrame)) {
        return false
      }

      const nextTrace = appendTraceFrames(current, frames)
      const autoPlay = optionsRef.current.autoPlay
      const cursor = autoPlay ? nextTrace.cursor : nextTrace.frames.length - 1
      const committed = cursor === nextTrace.cursor ? nextTrace : { ...nextTrace, cursor }

      // Commit the trace synchronously so a second dispatch in the same tick
      // validates against the frame this operation just produced.
      commitTrace(committed)
      commitStatus(autoPlay && frames.length > 1 ? "playing" : "paused")
      schedulePlayback()

      return true
    },
    [commitStatus, commitTrace, schedulePlayback],
  )

  const replaceFrames = useCallback(
    (frames: readonly TraceFrame<S>[]) => {
      if (!mountedRef.current) return
      cancelTimer()
      commitStatus("idle")
      commitTrace(createTrace(frames))
    },
    [cancelTimer, commitStatus, commitTrace],
  )

  const clear = useCallback(() => {
    if (!mountedRef.current) return
    cancelTimer()
    commitStatus("idle")
    commitTrace(createTrace())
  }, [cancelTimer, commitStatus, commitTrace])

  const changeSpeed = useCallback(
    (next: Speed) => {
      if (!mountedRef.current) return
      speedRef.current = next
      setSpeed(next)
      schedulePlayback()
    },
    [schedulePlayback],
  )

  // Committed props, never render-time ref writes. Layout synchronization runs
  // before browser events and makes retained callbacks consult current activity.
  useLayoutEffect(() => {
    const previous = optionsRef.current
    optionsRef.current = { active, autoPlay, baseDelayMs, onFrameChange }
    if (previous.active !== active || previous.autoPlay !== autoPlay) {
      retireAuthorization()
    }
    if (previous.active && !active) {
      pause()
    } else if (active && previous.baseDelayMs !== baseDelayMs) {
      schedulePlayback()
    }
  }, [active, autoPlay, baseDelayMs, onFrameChange, pause, retireAuthorization, schedulePlayback])

  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cancelTimer()
    }
  }, [cancelTimer])

  return {
    trace,
    frame,
    status,
    speed,
    isPlaying,
    canStepBack,
    canStepForward,
    canDispatch,
    dispatchAuthorization,
    play,
    pause,
    togglePlay,
    stepForward,
    stepBack,
    reset,
    selectFrame,
    appendFrames,
    replaceFrames,
    clear,
    setSpeed: changeSpeed,
  }
}
