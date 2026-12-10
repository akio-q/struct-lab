"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface InspectorPanelProps {
  label: string
  children: ReactNode
  /** Pinned, always-visible transport area kept out of the scrolling region. */
  footer?: ReactNode
  className?: string
}

/**
 * Inspector column. On desktop it sits beside the stage, capped to the viewport
 * with an independently scrolling body and a pinned footer, so a tall inspector
 * never stretches the stage or the page; below `lg` it becomes a full-width
 * stack under the canvas, with a visible heading so the section is easy to find
 * while scrolling.
 *
 * The body fades out at its bottom edge while more content is hidden below, so
 * the capped rail reads as scrollable instead of clipped.
 */
export function InspectorPanel({ label, children, footer, className }: InspectorPanelProps) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [moreBelow, setMoreBelow] = useState(false)

  const measure = useCallback(() => {
    const body = bodyRef.current

    if (!body) {
      return
    }

    const hidden = body.scrollHeight - body.scrollTop - body.clientHeight > 2
    setMoreBelow((previous) => (previous === hidden ? previous : hidden))
  }, [])

  useEffect(() => {
    const body = bodyRef.current

    if (!body) {
      return
    }

    body.addEventListener("scroll", measure, { passive: true })
    window.addEventListener("resize", measure)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(body)

    return () => {
      body.removeEventListener("scroll", measure)
      window.removeEventListener("resize", measure)
      observer?.disconnect()
    }
  }, [measure])

  // Children can grow or shrink without resizing the scroll container itself,
  // so re-check the overflow edge after every render.
  useEffect(measure)

  return (
    <aside
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-3",
        "lg:sticky lg:top-24 lg:max-h-[calc(100dvh-14rem)] lg:self-start lg:overflow-hidden",
        className,
      )}
    >
      <h2 className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase lg:hidden">
        Inspector
      </h2>
      <div
        ref={bodyRef}
        style={
          moreBelow
            ? { maskImage: "linear-gradient(to bottom, #000 calc(100% - 1.75rem), transparent)" }
            : undefined
        }
        className={cn(
          "flex min-w-0 flex-col gap-3",
          "lg:min-h-0 lg:inspector-scroll lg:flex-1 lg:overflow-y-auto lg:overscroll-y-contain lg:pr-1",
        )}
      >
        {children}
      </div>
      {footer}
    </aside>
  )
}

export interface InspectorSectionProps {
  title: string
  children: ReactNode
  className?: string
}

export function InspectorSection({ title, children, className }: InspectorSectionProps) {
  return (
    <section className={cn("rounded-xl border border-border/70 bg-background/30 p-3", className)}>
      <h3 className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
        {title}
      </h3>
      <div className="mt-2">{children}</div>
    </section>
  )
}
