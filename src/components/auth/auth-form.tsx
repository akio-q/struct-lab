"use client"

import { useEffect, useRef, useState } from "react"

/** Transient DOM inputs only. This owns neither a session nor an authentication state machine. */
export function useSensitiveForm() {
  const formRef = useRef<HTMLFormElement>(null)
  const operation = useRef<symbol | null>(null)
  const mounted = useRef(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [unexpectedError, setUnexpectedError] = useState(false)

  useEffect(() => {
    mounted.current = true
    const form = formRef.current
    const clearInputs = () => {
      operation.current = null
      form?.reset()
      form?.querySelectorAll("input").forEach((input) => {
        input.value = ""
      })
    }
    const clearDocumentInputs = () => {
      clearInputs()
      setErrors({})
      setUnexpectedError(false)
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearDocumentInputs()
    }
    const hasValues = () =>
      Array.from(form?.querySelectorAll("input") ?? []).some((input) => input.value !== "")
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (!hasValues()) return
      event.preventDefault()
      event.returnValue = ""
    }
    const confirmNavigation = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element) ||
        !hasValues()
      )
        return
      const link = event.target.closest<HTMLAnchorElement>("a[href]")
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return
      const destination = new URL(link.href)
      if (
        destination.pathname === window.location.pathname &&
        destination.origin === window.location.origin
      )
        return
      if (!window.confirm("Leave sign-in? Entered details will be cleared.")) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener("pagehide", clearDocumentInputs)
    window.addEventListener("pageshow", onPageShow)
    window.addEventListener("beforeunload", warnBeforeLeaving)
    document.addEventListener("click", confirmNavigation, true)
    return () => {
      mounted.current = false
      clearInputs()
      window.removeEventListener("pagehide", clearDocumentInputs)
      window.removeEventListener("pageshow", onPageShow)
      window.removeEventListener("beforeunload", warnBeforeLeaving)
      document.removeEventListener("click", confirmNavigation, true)
    }
  }, [])

  function validate(next: Record<string, string>) {
    setErrors(next)
    const first = Object.keys(next)[0]
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus()
    return first === undefined
  }

  function clearError(name: string) {
    setErrors((current) => {
      if (!(name in current)) return current
      const next = { ...current }
      delete next[name]
      return next
    })
  }

  function submit(action: () => Promise<unknown>) {
    if (operation.current !== null) return
    const identity = Symbol()
    operation.current = identity
    setUnexpectedError(false)
    void (async () => {
      try {
        // Results never drive UI state; the current public runtime snapshot does.
        await action()
      } catch {
        if (mounted.current && operation.current === identity) setUnexpectedError(true)
      } finally {
        if (operation.current === identity) operation.current = null
      }
    })()
  }

  return {
    formRef,
    errors,
    unexpectedError,
    validate,
    clearError,
    submit,
    isSubmitting: () => operation.current !== null,
  }
}

export function FieldError({ id, children }: { id: string; children?: string }) {
  return children ? (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  ) : null
}

export function FormNotice({ message }: { message?: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (message) ref.current?.focus()
  }, [message])
  return message ? (
    <p
      ref={ref}
      id="auth-form-notice"
      role="status"
      aria-live="polite"
      tabIndex={-1}
      className="rounded-lg border border-destructive/30 bg-destructive/[0.06] p-3 text-sm break-words text-destructive focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
    >
      {message}
    </p>
  ) : null
}
