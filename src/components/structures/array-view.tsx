"use client"

import { useId, useState } from "react"
import { useReducedMotion } from "framer-motion"
import { CircleDashed } from "lucide-react"
import { ArrayCanvas } from "@/components/structures/array/canvas"
import {
  accessArray,
  appendArray,
  ARRAY_IDLE_COMPLEXITY,
  clearArray,
  createArrayInitialFrame,
  createArrayState,
  insertArray,
  isArrayEmpty,
  popArray,
  removeArray,
  setArrayMode,
  type ArrayMode,
  type ArrayFrame,
  type ArrayState,
} from "@/components/structures/array/engine"
import { ComplexityBadge } from "@/components/structures/shared/complexity-badge"
import { InspectorPanel, InspectorSection } from "@/components/structures/shared/inspector-panel"
import { PlaybackControls } from "@/components/structures/shared/playback-controls"
import { PlaybackDock } from "@/components/structures/shared/playback-dock"
import { PointerInspector } from "@/components/structures/shared/pointer-inspector"
import { StageFrame } from "@/components/structures/shared/stage-frame"
import { StepLog } from "@/components/structures/shared/step-log"
import { TraceAnnouncer } from "@/components/structures/shared/trace-announcer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts"
import { useTracePlayer } from "@/hooks/use-trace-player"
import type { PointerEntry } from "@/lib/structures/types"
import { cn } from "@/lib/utils"

const INITIAL_VALUES = [12, 7, 24] as const
const ARRAY_MODES: readonly ArrayMode[] = ["static", "dynamic"]
const MODE_LABELS: Record<ArrayMode, string> = {
  static: "Static",
  dynamic: "Dynamic",
}

interface InputError {
  field: "value" | "index"
  message: string
}

function parseFiniteNumber(input: string): number | null {
  if (input.trim() === "") {
    return null
  }

  const value = Number(input)

  return Number.isFinite(value) ? value : null
}

export interface ArrayViewProps {
  active?: boolean
}

export function ArrayView({ active = true }: ArrayViewProps) {
  const [initialFrame] = useState<ArrayFrame>(() =>
    createArrayInitialFrame(createArrayState({ initialValues: INITIAL_VALUES })),
  )
  const [valueInput, setValueInput] = useState("42")
  const [indexInput, setIndexInput] = useState("0")
  const [inputError, setInputError] = useState<InputError | null>(null)
  const reduceMotion = useReducedMotion()
  const player = useTracePlayer<ArrayState>({
    active,
    autoPlay: !reduceMotion,
    initialFrames: [initialFrame],
  })
  useKeyboardShortcuts({
    active,
    speed: player.speed,
    onTogglePlay: player.togglePlay,
    onStepBack: player.stepBack,
    onStepForward: player.stepForward,
    onReset: player.reset,
    onSpeedChange: player.setSpeed,
  })
  const state = player.frame?.state ?? initialFrame.state
  const valueId = useId()
  const indexId = useId()
  const errorId = useId()

  const complexity = player.frame?.complexity ?? ARRAY_IDLE_COMPLEXITY
  const canDispatch = player.canDispatch
  const isEmpty = isArrayEmpty(state)
  const pointers: PointerEntry[] = [
    { label: "length", value: state.items.length },
    { label: "capacity", value: state.capacity },
    {
      label: "free",
      value: state.capacity - state.items.length,
      tone:
        state.items.length >= state.capacity
          ? state.mode === "static"
            ? "danger"
            : "pointer"
          : "default",
    },
    {
      label: "mode",
      value: state.mode,
      tone: state.mode === "dynamic" ? "pointer" : "default",
    },
  ]

  function resetInputError() {
    if (inputError) {
      setInputError(null)
    }
  }

  function dispatch(frames: ArrayFrame[]): boolean {
    return player.appendFrames(frames, player.dispatchAuthorization)
  }

  function handleAppend() {
    if (!canDispatch) {
      return
    }

    const value = parseFiniteNumber(valueInput)

    if (value === null) {
      setInputError({ field: "value", message: "Enter a finite number for the value." })
      return
    }

    if (dispatch(appendArray(state, value))) {
      setInputError(null)
    }
  }

  function handleInsert() {
    if (!canDispatch) {
      return
    }

    const index = parseFiniteNumber(indexInput)
    const value = parseFiniteNumber(valueInput)

    if (index === null) {
      setInputError({ field: "index", message: "Enter an index for insertion." })
      return
    }

    if (value === null) {
      setInputError({ field: "value", message: "Enter a finite number for the value." })
      return
    }

    if (dispatch(insertArray(state, index, value))) {
      setInputError(null)
    }
  }

  function handleAccess() {
    if (!canDispatch) {
      return
    }

    const index = parseFiniteNumber(indexInput)

    if (index === null) {
      setInputError({ field: "index", message: "Enter an index to access." })
      return
    }

    if (dispatch(accessArray(state, index))) {
      setInputError(null)
    }
  }

  function handleRemove() {
    if (!canDispatch) {
      return
    }

    const index = parseFiniteNumber(indexInput)

    if (index === null) {
      setInputError({ field: "index", message: "Enter an index to remove." })
      return
    }

    if (dispatch(removeArray(state, index))) {
      setInputError(null)
    }
  }

  function handlePop() {
    if (!canDispatch) {
      return
    }

    if (dispatch(popArray(state))) {
      setInputError(null)
    }
  }

  function handleClear() {
    if (!canDispatch) {
      return
    }

    if (dispatch(clearArray(state))) {
      setInputError(null)
    }
  }

  function handleModeChange(mode: ArrayMode) {
    if (!canDispatch || state.mode === mode) {
      return
    }

    if (dispatch(setArrayMode(state, mode))) {
      setInputError(null)
    }
  }

  const modeToggle = (
    <div
      role="group"
      aria-label="Array mode"
      className="inline-flex items-center rounded-lg border border-border/70 bg-background/40 p-0.5"
    >
      {ARRAY_MODES.map((mode) => {
        const isCurrent = state.mode === mode

        return (
          <button
            key={mode}
            type="button"
            onClick={() => handleModeChange(mode)}
            aria-pressed={isCurrent}
            disabled={!canDispatch}
            className={cn(
              "h-6 touch-manipulation rounded-md px-2 font-mono text-[10px] tracking-wide uppercase transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11",
              "focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
              isCurrent
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground",
            )}
          >
            {MODE_LABELS[mode]}
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="grid min-w-0 gap-4 p-4 pb-40 sm:p-5 sm:pb-40 lg:grid-cols-[minmax(0,1fr)_20rem] lg:pb-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      {/* The structure panel owns the card surface; keep the stage flush with it. */}
      <StageFrame
        title="Array"
        description="Append, insert, access, and remove values while the trace explains each step."
        actions={modeToggle}
        contentClassName="gap-3"
        className="min-w-0 border-0 bg-transparent shadow-none"
      >
        <TraceAnnouncer
          frame={player.frame}
          cursor={player.trace.cursor}
          total={player.trace.frames.length}
        />
        <ArrayCanvas state={state} highlights={player.frame?.highlights} />

        {isEmpty ? (
          <div className="flex items-start gap-2 rounded-xl border border-dashed border-border/70 bg-background/20 px-3 py-2.5">
            <CircleDashed
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0">
              <p className="text-xs font-medium">The array is empty.</p>
              <p className="mt-0.5 text-[11px] text-pretty text-muted-foreground">
                Append a value or insert at index 0 to start filling the buffer.
              </p>
            </div>
          </div>
        ) : null}

        <div className="rounded-xl border border-border/70 bg-background/30">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
            <h3 className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
              Operations
            </h3>
            <span className="text-[10px] text-muted-foreground">Runs from the visible step</span>
          </div>

          <div className="p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={valueId}
                  className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase"
                >
                  Value
                </label>
                <Input
                  id={valueId}
                  name="array-value"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  autoComplete="off"
                  spellCheck={false}
                  value={valueInput}
                  onChange={(event) => {
                    setValueInput(event.target.value)
                    resetInputError()
                  }}
                  aria-invalid={inputError?.field === "value" ? true : undefined}
                  aria-describedby={inputError?.field === "value" ? errorId : undefined}
                  className="font-mono text-sm tabular-nums"
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={indexId}
                  className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase"
                >
                  Index
                </label>
                <Input
                  id={indexId}
                  name="array-index"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  autoComplete="off"
                  spellCheck={false}
                  value={indexInput}
                  onChange={(event) => {
                    setIndexInput(event.target.value)
                    resetInputError()
                  }}
                  aria-invalid={inputError?.field === "index" ? true : undefined}
                  aria-describedby={inputError?.field === "index" ? errorId : undefined}
                  className="font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            {inputError ? (
              <p id={errorId} role="alert" className="mt-2 text-[11px] text-destructive">
                {inputError.message}
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button type="button" size="sm" onClick={handleAppend} disabled={!canDispatch}>
                Append
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleInsert}
                disabled={!canDispatch}
              >
                Insert
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAccess}
                disabled={!canDispatch}
              >
                Access
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleRemove}
                disabled={!canDispatch}
              >
                Remove
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handlePop}
                disabled={!canDispatch}
              >
                Pop
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={handleClear}
                disabled={!canDispatch}
              >
                Clear
              </Button>
            </div>

            {!canDispatch ? (
              <p
                data-testid="operation-availability"
                className="mt-2 text-[11px] text-muted-foreground"
              >
                Finish the current operation to run another.
              </p>
            ) : null}
          </div>
        </div>
      </StageFrame>

      <InspectorPanel
        label="Array inspector"
        footer={
          <PlaybackDock>
            <PlaybackControls
              status={player.status}
              speed={player.speed}
              cursor={player.trace.cursor}
              total={player.trace.frames.length}
              onTogglePlay={player.togglePlay}
              onStepBack={player.stepBack}
              onStepForward={player.stepForward}
              onReset={player.reset}
              onSpeedChange={player.setSpeed}
            />
          </PlaybackDock>
        }
      >
        <InspectorSection title="Current step">
          <p className="font-mono text-xs text-foreground">
            {player.frame ? `${player.frame.operation} · ${player.frame.phase}` : "Idle"}
          </p>
          <p className="mt-1 text-xs text-pretty text-muted-foreground">
            {player.frame?.detail ?? "Run an operation to start a trace."}
          </p>
        </InspectorSection>

        <InspectorSection title="Complexity">
          <ComplexityBadge complexity={complexity} />
        </InspectorSection>

        <InspectorSection title="State">
          <PointerInspector pointers={pointers} />
        </InspectorSection>

        <InspectorSection title="Trace">
          <StepLog
            entries={player.trace.frames}
            cursor={player.trace.cursor}
            onSelect={player.selectFrame}
            className="max-h-56 overflow-y-auto overscroll-y-contain pr-1"
          />
        </InspectorSection>
      </InspectorPanel>
    </div>
  )
}
