import type { PointerEntry, PointerTone } from "@/lib/structures/types"
import { cn } from "@/lib/utils"

export interface PointerInspectorProps {
  pointers: readonly PointerEntry[]
  className?: string
}

const toneClasses: Record<PointerTone, string> = {
  default: "text-foreground",
  pointer: "text-pointer",
  success: "text-success",
  danger: "text-destructive",
}

/**
 * Compact readout grid: label above value, two tiles per row so long pointer
 * lists stay short and scan like an instrument panel.
 */
export function PointerInspector({ pointers, className }: PointerInspectorProps) {
  if (pointers.length === 0) {
    return <p className={cn("text-xs text-muted-foreground", className)}>No pointer state yet.</p>
  }

  return (
    <dl className={cn("grid grid-cols-2 gap-1.5 max-[359px]:grid-cols-1", className)}>
      {pointers.map((pointer) => (
        <div
          key={pointer.label}
          className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border/60 bg-background/30 px-2 py-1.5"
        >
          <dt className="truncate font-mono text-[10px] leading-4 tracking-[0.1em] text-muted-foreground uppercase">
            {pointer.label}
          </dt>
          <dd
            className={cn(
              "truncate font-mono text-xs leading-4 tabular-nums",
              toneClasses[pointer.tone ?? "default"],
            )}
          >
            {pointer.value === null ? "null" : pointer.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
