import type { Complexity } from "@/lib/structures/types"
import { cn } from "@/lib/utils"

export interface ComplexityBadgeProps {
  complexity: Complexity
  className?: string
}

export function ComplexityBadge({ complexity, className }: ComplexityBadgeProps) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-primary/20 bg-primary/10 px-2 py-1 font-mono text-[11px]">
          <span className="text-primary">Model time</span>
          <span className="font-semibold text-primary">{complexity.time}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/40 px-2 py-1 font-mono text-[11px]">
          <span className="text-muted-foreground">Data space</span>
          <span className="font-semibold text-foreground">{complexity.space}</span>
        </span>
      </div>
      <p className="text-[11px] leading-snug text-pretty break-words text-muted-foreground">
        {complexity.note}
      </p>
      <p className="text-[11px] leading-snug text-pretty break-words text-muted-foreground">
        Model time measures the modeled action or current trace step, not total application runtime.
        Data space counts stored item/node records, not auxiliary allocations, modeled spare
        capacity, or retained trace history. n is the stored item/node count. Trace generation and
        rendering add separate overhead.
      </p>
    </div>
  )
}
