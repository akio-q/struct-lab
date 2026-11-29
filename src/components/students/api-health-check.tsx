"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "cn"
import { Activity, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getHealth } from "@/lib/api/students"
import { isApiConfigured } from "@/lib/config"

type HealthState = "idle" | "checking" | "available" | "unavailable"

const STATUS_MESSAGES: Readonly<Record<HealthState, string>> = {
  idle: "Not checked. Registration does not require a health check.",
  checking: "Checking the API…",
  available: "The API is reachable.",
  unavailable: "The health check failed. Registration may still work.",
}

export interface ApiHealthCheckProps {
  readonly className?: string
}

/**
 * Optional, one-shot API health check.
 *
 * Nothing runs on mount and nothing polls. Each press sends at most one
 * `GET /health`; failures are informational and never disable registration.
 */
export function ApiHealthCheck({ className }: ApiHealthCheckProps) {
  const [state, setState] = useState<HealthState>("idle")
  const controllerRef = useRef<AbortController | null>(null)
  const checkingRef = useRef(false)
  const mountedRef = useRef(true)
  const configured = isApiConfigured()

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
      controllerRef.current?.abort()
    }
  }, [])

  async function handleCheck() {
    if (!configured || checkingRef.current) {
      return
    }

    checkingRef.current = true
    const controller = new AbortController()
    controllerRef.current = controller
    setState("checking")

    try {
      await getHealth({ signal: controller.signal })

      if (mountedRef.current && !controller.signal.aborted) {
        setState("available")
      }
    } catch {
      if (mountedRef.current && !controller.signal.aborted) {
        setState("unavailable")
      }
    } finally {
      checkingRef.current = false

      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
    }
  }

  const message = configured
    ? STATUS_MESSAGES[state]
    : "API status is unavailable because the API is not configured for this deployment."

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border/70 bg-panel/40 px-3 py-3 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">Service status</p>
        <p
          role="status"
          aria-live="polite"
          className="mt-0.5 text-xs text-pretty text-muted-foreground"
        >
          {message}
        </p>
      </div>

      {configured ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleCheck}
          disabled={state === "checking"}
          className="w-full shrink-0 sm:w-auto"
        >
          {state === "checking" ? (
            <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : (
            <Activity aria-hidden="true" />
          )}
          {state === "checking" ? "Checking…" : "Check API status"}
        </Button>
      ) : null}
    </div>
  )
}
