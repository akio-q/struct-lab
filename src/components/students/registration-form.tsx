"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import Link from "next/link"
import { cn } from "cn"
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Loader2,
  RotateCcw,
  ShieldAlert,
} from "lucide-react"
import { ApiHealthCheck } from "@/components/students/api-health-check"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ApiError } from "@/lib/api/errors"
import { createStudent } from "@/lib/api/students"
import type { Student } from "@/lib/api/types"
import { isApiConfigured } from "@/lib/config"
import {
  FULL_NAME_MAX_LENGTH,
  FULL_NAME_REQUIRED_MESSAGE,
  FULL_NAME_TOO_LONG_MESSAGE,
  FULL_NAME_UNSUPPORTED_CHARACTERS_MESSAGE,
  FULL_NAME_VISIBLE_CHARACTERS_MESSAGE,
  GROUP_MAX_LENGTH,
  GROUP_REQUIRED_MESSAGE,
  GROUP_TOO_LONG_MESSAGE,
  GROUP_UNSUPPORTED_CHARACTERS_MESSAGE,
  GROUP_VISIBLE_CHARACTERS_MESSAGE,
  validateStudentRegistration,
  type StudentRegistrationErrors,
} from "@/lib/students/validation"

// Inputs remain inert until React has attached its handlers. Without this,
// an input event that lands before hydration is preserved in the DOM only for
// the first controlled update to overwrite it with the still-empty state.
const subscribeHydration = () => () => {}
const clientReady = () => true
const serverReady = () => false

type RegistrationNotice =
  | {
      readonly kind: "definitive"
      readonly title: string
      readonly message: string
    }
  | {
      readonly kind: "ambiguous"
      readonly title: string
      readonly message: string
    }

const SERVER_FIELD_ERRORS: Readonly<Record<string, StudentRegistrationErrors>> = {
  "fullName must be a non-empty string": { fullName: FULL_NAME_REQUIRED_MESSAGE },
  "fullName must be at most 200 characters": { fullName: FULL_NAME_TOO_LONG_MESSAGE },
  "fullName contains unsupported characters": {
    fullName: FULL_NAME_UNSUPPORTED_CHARACTERS_MESSAGE,
  },
  "fullName must contain visible characters": { fullName: FULL_NAME_VISIBLE_CHARACTERS_MESSAGE },
  "group must be a non-empty string": { group: GROUP_REQUIRED_MESSAGE },
  "group must be at most 50 characters": { group: GROUP_TOO_LONG_MESSAGE },
  "group contains unsupported characters": { group: GROUP_UNSUPPORTED_CHARACTERS_MESSAGE },
  "group must contain visible characters": { group: GROUP_VISIBLE_CHARACTERS_MESSAGE },
}

const AMBIGUOUS_NOTICE: RegistrationNotice = {
  kind: "ambiguous",
  title: "Registration may have completed",
  message:
    "We could not confirm whether your details were saved. The request may have reached the service, so submitting again could create a duplicate record. Check with your teacher before trying again. No automatic retry was attempted.",
}

const UNCONFIRMED_NOTICE: RegistrationNotice = {
  kind: "ambiguous",
  title: "Registration could not be confirmed",
  message:
    "The service returned an unexpected response. Your registration may have succeeded, but we could not confirm it. Submitting again could create a duplicate record. Check with your teacher before trying again. No automatic retry was attempted.",
}

const PAYLOAD_REJECTED_NOTICE: RegistrationNotice = {
  kind: "definitive",
  title: "Request not accepted",
  message:
    "The service rejected the request before saving anything because it was too large. Shorten your name or group before submitting again.",
}

const FORMAT_REJECTED_NOTICE: RegistrationNotice = {
  kind: "definitive",
  title: "Request not accepted",
  message:
    "The service rejected the request before saving anything because the format was not supported. Contact the site maintainer before submitting again.",
}

const VALIDATION_REJECTED_NOTICE: RegistrationNotice = {
  kind: "definitive",
  title: "Check your details",
  message: "The service rejected the registration. Review the name and group, then try again.",
}

const createdAtFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
})

function formatCreatedAt(value: string): string {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return createdAtFormatter.format(date)
}

function getServerFieldErrors(error: unknown): StudentRegistrationErrors | null {
  if (!(error instanceof ApiError) || error.kind !== "http" || error.status !== 400) {
    return null
  }

  if (error.serverMessage === null) {
    return null
  }

  return SERVER_FIELD_ERRORS[error.serverMessage] ?? null
}

function getRegistrationNotice(error: unknown): RegistrationNotice {
  if (error instanceof ApiError) {
    if (error.kind === "invalid-response") {
      return UNCONFIRMED_NOTICE
    }

    if (error.kind === "http") {
      if (error.status === 413) {
        return PAYLOAD_REJECTED_NOTICE
      }

      if (error.status === 415) {
        return FORMAT_REJECTED_NOTICE
      }

      if (error.status === 429 || (error.status !== null && error.status >= 500)) {
        return AMBIGUOUS_NOTICE
      }

      if (error.status === 400) {
        return VALIDATION_REJECTED_NOTICE
      }
    }

    if (error.kind === "timeout" || error.kind === "network" || error.kind === "aborted") {
      return AMBIGUOUS_NOTICE
    }
  }

  // Any unknown failure after the request starts may still have reached the
  // service. Treat it as ambiguous rather than claiming nothing was saved.
  return AMBIGUOUS_NOTICE
}

export function RegistrationForm() {
  const [values, setValues] = useState({ fullName: "", group: "" })
  const [errors, setErrors] = useState<StudentRegistrationErrors>({})
  const [notice, setNotice] = useState<RegistrationNotice | null>(null)
  const [receipt, setReceipt] = useState<Student | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const [configurationUnavailable, setConfigurationUnavailable] = useState(() => !isApiConfigured())
  const [resetCount, setResetCount] = useState(0)
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady)

  const fullNameRef = useRef<HTMLInputElement>(null)
  const groupRef = useRef<HTMLInputElement>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const successRef = useRef<HTMLDivElement>(null)
  const requestControllerRef = useRef<AbortController | null>(null)
  const submissionRef = useRef<"ready" | "pending" | "ambiguous" | "confirmed">("ready")
  const acknowledgedRef = useRef(false)
  const mountedRef = useRef(true)

  const configured = isApiConfigured() && !configurationUnavailable
  const isAmbiguous = notice?.kind === "ambiguous"
  const canSubmit =
    !isSubmitting && (!isAmbiguous || acknowledged) && !configurationUnavailable && configured
  const hasUnsavedDetails =
    receipt === null &&
    configured &&
    (isSubmitting || isAmbiguous || values.fullName !== "" || values.group !== "")

  useEffect(() => {
    if (!hasUnsavedDetails) {
      return
    }

    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }

    // The server-rendered page owns its navigation links. Guard their normal
    // same-tab clicks without moving form state into the page or playground.
    function confirmLeaving(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      ) {
        return
      }

      const link = event.target.closest<HTMLAnchorElement>("a[href]")
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) {
        return
      }

      const destination = new URL(link.href)
      if (
        destination.origin !== window.location.origin ||
        destination.pathname === window.location.pathname
      ) {
        return
      }

      if (
        !window.confirm(
          "Leave registration? Unsaved details will be lost. Any registration already received by the service may still complete.",
        )
      ) {
        event.preventDefault()
        event.stopPropagation()
      }
    }

    window.addEventListener("beforeunload", warnBeforeLeaving)
    document.addEventListener("click", confirmLeaving, true)
    return () => {
      window.removeEventListener("beforeunload", warnBeforeLeaving)
      document.removeEventListener("click", confirmLeaving, true)
    }
  }, [hasUnsavedDetails])

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
      requestControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (receipt !== null) {
      successRef.current?.focus()
    }
  }, [receipt])

  useEffect(() => {
    if (notice !== null) {
      noticeRef.current?.focus()
    }
  }, [notice])

  useEffect(() => {
    if (resetCount > 0) {
      fullNameRef.current?.focus()
    }
  }, [resetCount])

  function focusFirstInvalidField(nextErrors: StudentRegistrationErrors) {
    if (nextErrors.fullName !== undefined) {
      fullNameRef.current?.focus()
      return
    }

    if (nextErrors.group !== undefined) {
      groupRef.current?.focus()
      return
    }

    if (nextErrors.requestBody !== undefined) {
      formErrorRef.current?.focus()
    }
  }

  function handleFieldChange(field: "fullName" | "group", value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => {
      if (current[field] === undefined && current.requestBody === undefined) {
        return current
      }

      const next = { ...current }
      delete next[field]
      delete next.requestBody
      return next
    })
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (submissionRef.current === "pending" || submissionRef.current === "confirmed") {
      return
    }

    if (submissionRef.current === "ambiguous" && !acknowledgedRef.current) {
      return
    }

    if (!configured) {
      setConfigurationUnavailable(true)
      return
    }

    const validation = validateStudentRegistration(values)
    setErrors(validation.errors)

    if (!validation.isValid) {
      focusFirstInvalidField(validation.errors)
      return
    }

    // Set synchronously, before the first await, so a second submit event in
    // the same tick cannot start another POST.
    submissionRef.current = "pending"
    acknowledgedRef.current = false
    const controller = new AbortController()
    requestControllerRef.current = controller
    setIsSubmitting(true)
    setAcknowledged(false)
    setNotice(null)

    try {
      const student = await createStudent(validation.values, { signal: controller.signal })

      if (!mountedRef.current || controller.signal.aborted) {
        return
      }

      submissionRef.current = "confirmed"
      setReceipt(student)
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) {
        return
      }

      if (error instanceof ApiError && error.kind === "configuration") {
        setConfigurationUnavailable(true)
        return
      }

      const serverFieldErrors = getServerFieldErrors(error)

      if (serverFieldErrors !== null) {
        setErrors(serverFieldErrors)
        focusFirstInvalidField(serverFieldErrors)
        return
      }

      const nextNotice = getRegistrationNotice(error)
      submissionRef.current = nextNotice.kind === "ambiguous" ? "ambiguous" : "ready"
      setNotice(nextNotice)
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false)
      }

      if (submissionRef.current === "pending") {
        submissionRef.current = "ready"
      }

      if (requestControllerRef.current === controller) {
        requestControllerRef.current = null
      }
    }
  }

  function handleRegisterAnother() {
    submissionRef.current = "ready"
    acknowledgedRef.current = false
    setValues({ fullName: "", group: "" })
    setErrors({})
    setNotice(null)
    setReceipt(null)
    setIsSubmitting(false)
    setAcknowledged(false)
    setResetCount((count) => count + 1)
  }

  const fullNameError = errors.fullName
  const groupError = errors.group
  const formError = errors.requestBody
  const fullNameDescribedBy = [
    "full-name-hint",
    fullNameError === undefined ? null : "full-name-error",
    formError === undefined ? null : "registration-form-error",
  ]
    .filter((value): value is string => value !== null)
    .join(" ")
  const groupDescribedBy = [
    "group-hint",
    groupError === undefined ? null : "group-error",
    formError === undefined ? null : "registration-form-error",
  ]
    .filter((value): value is string => value !== null)
    .join(" ")

  return (
    <div className="flex flex-col gap-3">
      <Card className="border border-border/70 bg-panel/80 shadow-[0_24px_80px_-48px_rgba(0,0,0,0.9)] ring-0">
        <CardHeader className="border-b border-border/60 pb-4">
          <h2
            id="registration-form-title"
            className="font-heading text-lg font-medium tracking-[-0.01em]"
          >
            Registration details
          </h2>
          <CardDescription>
            Use the name and group your teacher will recognize from the roster.
          </CardDescription>
        </CardHeader>

        <CardContent className="pt-4">
          {receipt !== null ? (
            <div
              ref={successRef}
              tabIndex={-1}
              role="status"
              aria-live="polite"
              className="rounded-xl border border-success/30 bg-success/[0.06] p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
                <div className="min-w-0">
                  <h2 className="text-base font-medium text-foreground">Registration confirmed</h2>
                  <p className="mt-1 text-sm text-pretty text-muted-foreground">
                    Your details were saved. Keep this receipt in case your teacher asks for it.
                  </p>
                </div>
              </div>

              <dl className="mt-4 grid gap-3 rounded-lg border border-border/70 bg-background/40 p-3.5 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    Full name
                  </dt>
                  <dd translate="no" className="mt-1 text-sm break-words text-foreground">
                    {receipt.fullName}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    Group
                  </dt>
                  <dd translate="no" className="mt-1 font-mono text-sm break-words text-foreground">
                    {receipt.group}
                  </dd>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    Student ID
                  </dt>
                  <dd translate="no" className="mt-1 font-mono text-xs break-all text-foreground">
                    {receipt.studentId}
                  </dd>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    Registered at
                  </dt>
                  <dd className="mt-1 text-sm break-words text-foreground">
                    <time dateTime={receipt.createdAt} title={receipt.createdAt}>
                      {formatCreatedAt(receipt.createdAt)}
                    </time>
                  </dd>
                </div>
              </dl>

              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button type="button" onClick={handleRegisterAnother} className="w-full sm:w-auto">
                  <RotateCcw aria-hidden="true" />
                  Register another student
                </Button>
                <Button asChild variant="outline" className="w-full sm:w-auto">
                  <Link href="/">Back to playground</Link>
                </Button>
              </div>
            </div>
          ) : configurationUnavailable ? (
            <div
              role="status"
              className="rounded-xl border border-destructive/30 bg-destructive/[0.06] p-4"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  aria-hidden="true"
                  className="mt-0.5 size-5 shrink-0 text-destructive"
                />
                <div className="min-w-0">
                  <h2 className="text-base font-medium text-foreground">
                    Registration unavailable
                  </h2>
                  <p className="mt-1 text-sm text-pretty text-muted-foreground">
                    Student registration is not available because the API is not configured for this
                    deployment. No information has been sent. The playground is still available.
                  </p>
                </div>
              </div>
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link href="/">Back to playground</Link>
              </Button>
            </div>
          ) : (
            <form
              aria-labelledby="registration-form-title"
              aria-busy={isSubmitting}
              noValidate
              onSubmit={handleSubmit}
              className="flex flex-col gap-5"
            >
              <p role="status" aria-live="polite" className="sr-only">
                {Object.keys(errors).length > 0
                  ? "Review the highlighted fields before submitting."
                  : ""}
              </p>
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor="full-name" className="text-sm font-medium text-foreground">
                    Full name
                  </label>
                  <span
                    aria-hidden="true"
                    className="text-[11px] text-muted-foreground tabular-nums"
                  >
                    {values.fullName.trim().length}/{FULL_NAME_MAX_LENGTH}
                  </span>
                </div>
                <Input
                  ref={fullNameRef}
                  id="full-name"
                  name="fullName"
                  type="text"
                  autoComplete="name"
                  required
                  disabled={!hydrated}
                  readOnly={isSubmitting}
                  value={values.fullName}
                  onChange={(event) => handleFieldChange("fullName", event.target.value)}
                  aria-invalid={fullNameError !== undefined}
                  aria-describedby={fullNameDescribedBy}
                  className="h-10"
                />
                <p id="full-name-hint" className="text-xs text-muted-foreground">
                  As it should appear on the roster. Leading and trailing spaces are removed.
                </p>
                {fullNameError !== undefined ? (
                  <p id="full-name-error" className="text-xs text-destructive">
                    {fullNameError}
                  </p>
                ) : null}
              </div>

              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor="group" className="text-sm font-medium text-foreground">
                    Group
                  </label>
                  <span
                    aria-hidden="true"
                    className="text-[11px] text-muted-foreground tabular-nums"
                  >
                    {values.group.trim().length}/{GROUP_MAX_LENGTH}
                  </span>
                </div>
                <Input
                  ref={groupRef}
                  id="group"
                  name="group"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={!hydrated}
                  readOnly={isSubmitting}
                  value={values.group}
                  onChange={(event) => handleFieldChange("group", event.target.value)}
                  aria-invalid={groupError !== undefined}
                  aria-describedby={groupDescribedBy}
                  className="h-10"
                />
                <p id="group-hint" className="text-xs text-muted-foreground">
                  For example, CS-101 or ІП-21. Leading and trailing spaces are removed.
                </p>
                {groupError !== undefined ? (
                  <p id="group-error" className="text-xs text-destructive">
                    {groupError}
                  </p>
                ) : null}
              </div>

              {formError !== undefined ? (
                <p
                  ref={formErrorRef}
                  id="registration-form-error"
                  tabIndex={-1}
                  className="rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-xs text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
                >
                  {formError}
                </p>
              ) : null}

              {notice !== null ? (
                <div
                  ref={noticeRef}
                  tabIndex={-1}
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "rounded-xl border p-3.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    notice.kind === "ambiguous"
                      ? "border-pointer/30 bg-pointer/[0.06]"
                      : "border-destructive/30 bg-destructive/[0.06]",
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    {notice.kind === "ambiguous" ? (
                      <ShieldAlert
                        aria-hidden="true"
                        className="mt-0.5 size-5 shrink-0 text-pointer"
                      />
                    ) : (
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-5 shrink-0 text-destructive"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{notice.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-pretty text-muted-foreground">
                        {notice.message}
                      </p>
                    </div>
                  </div>

                  {notice.kind === "ambiguous" ? (
                    <label
                      htmlFor="ambiguous-acknowledgement"
                      className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-pointer/20 bg-background/40 p-2.5"
                    >
                      <input
                        id="ambiguous-acknowledgement"
                        name="acknowledgeUncertainResult"
                        type="checkbox"
                        checked={acknowledged}
                        onChange={(event) => {
                          acknowledgedRef.current = event.target.checked
                          setAcknowledged(event.target.checked)
                        }}
                        className="mt-0.5 size-4 shrink-0 accent-pointer focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
                      />
                      <span className="text-xs leading-relaxed text-foreground">
                        I understand this student may already be registered.
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-col gap-2">
                <p className="text-xs text-pretty text-muted-foreground">
                  Leaving during a request does not undo a registration already received by the
                  service.
                </p>
                <Button
                  type="submit"
                  size="lg"
                  disabled={!canSubmit || !hydrated}
                  className="h-10 w-full px-4 sm:w-auto sm:self-start"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none"
                      />
                      Registering…
                    </>
                  ) : (
                    <>
                      Register student
                      <ArrowRight aria-hidden="true" />
                    </>
                  )}
                </Button>
                {isSubmitting ? (
                  <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
                    Sending your registration…
                  </p>
                ) : null}
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <ApiHealthCheck />
    </div>
  )
}
