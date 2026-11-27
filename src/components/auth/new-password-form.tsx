"use client"

import { useRef, type FormEvent } from "react"
import { Loader2 } from "lucide-react"
import { FieldError, FormNotice, useSensitiveForm } from "@/components/auth/auth-form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { AuthActions, AuthSnapshot } from "@/lib/auth/runtime-types"
import type { RequiredAttributeInput, RequiredAttributeName } from "@/lib/auth/types"

const AUTOCOMPLETE: Record<RequiredAttributeName, string> = {
  email: "email",
  name: "name",
  given_name: "given-name",
  family_name: "family-name",
  phone_number: "tel",
}

export function NewPasswordForm({
  snapshot,
  completeNewPassword,
  cancelChallenge,
}: {
  snapshot: Extract<AuthSnapshot, { status: "new-password-required" }>
  completeNewPassword: AuthActions["completeNewPassword"]
  cancelChallenge: AuthActions["cancelChallenge"]
}) {
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmationRef = useRef<HTMLInputElement>(null)
  const { formRef, errors, unexpectedError, validate, clearError, submit, isSubmitting } =
    useSensitiveForm()

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (snapshot.pending || isSubmitting()) return
    const password = passwordRef.current?.value ?? ""
    const confirmation = confirmationRef.current?.value ?? ""
    const errors: Record<string, string> = {}
    if (password === "") errors.newPassword = "Enter a new password."
    if (confirmation === "") errors.confirmPassword = "Confirm your new password."
    else if (password !== confirmation)
      errors.confirmPassword = "Passwords do not match. Enter the same password in both fields."
    const attributes: RequiredAttributeInput[] = snapshot.requiredAttributes.map((attribute) => {
      const input = formRef.current?.elements.namedItem(attribute.name)
      const value = input instanceof HTMLInputElement ? input.value : ""
      if (value.trim() === "")
        errors[attribute.name] = `Enter your ${attribute.label.toLowerCase()}.`
      return { name: attribute.name, value }
    })
    if (!validate(errors)) return
    if (passwordRef.current) passwordRef.current.value = ""
    if (confirmationRef.current) confirmationRef.current.value = ""
    submit(() => completeNewPassword(password, attributes))
  }

  return (
    <form
      ref={formRef}
      aria-labelledby="auth-panel-title"
      aria-busy={snapshot.pending}
      noValidate
      onSubmit={onSubmit}
      className="grid gap-5"
    >
      <FormNotice
        message={
          unexpectedError
            ? "The password could not be updated. Cancel and sign in again."
            : snapshot.error?.message
        }
      />
      <p role="status" aria-live="polite" className="sr-only">
        {Object.keys(errors).length
          ? "Review the highlighted fields before updating your password."
          : ""}
      </p>
      <div className="grid gap-1.5">
        <label htmlFor="new-password" className="text-sm font-medium">
          New password
        </label>
        <Input
          ref={passwordRef}
          id="new-password"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          readOnly={snapshot.pending}
          aria-invalid={Boolean(errors.newPassword)}
          aria-describedby={
            errors.newPassword ? "new-password-hint new-password-error" : "new-password-hint"
          }
          onChange={() => clearError("newPassword")}
          className="h-11"
        />
        <p id="new-password-hint" className="text-xs text-muted-foreground">
          The sign-in service checks your password policy. Spaces are preserved.
        </p>
        <FieldError id="new-password-error">{errors.newPassword}</FieldError>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="confirm-password" className="text-sm font-medium">
          Confirm new password
        </label>
        <Input
          ref={confirmationRef}
          id="confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          readOnly={snapshot.pending}
          aria-invalid={Boolean(errors.confirmPassword)}
          aria-describedby={errors.confirmPassword ? "confirm-password-error" : undefined}
          onChange={() => clearError("confirmPassword")}
          className="h-11"
        />
        <FieldError id="confirm-password-error">{errors.confirmPassword}</FieldError>
      </div>
      {snapshot.requiredAttributes.map((attribute) => (
        <div key={attribute.name} className="grid gap-1.5">
          <label htmlFor={`challenge-${attribute.name}`} className="text-sm font-medium">
            {attribute.label}
          </label>
          <Input
            id={`challenge-${attribute.name}`}
            name={attribute.name}
            type={attribute.inputType}
            inputMode={
              attribute.inputType === "tel"
                ? "tel"
                : attribute.inputType === "email"
                  ? "email"
                  : "text"
            }
            autoComplete={AUTOCOMPLETE[attribute.name]}
            spellCheck={false}
            required
            readOnly={snapshot.pending}
            aria-invalid={Boolean(errors[attribute.name])}
            aria-describedby={
              errors[attribute.name] ? `challenge-${attribute.name}-error` : undefined
            }
            onChange={() => clearError(attribute.name)}
            className="h-11"
          />
          <FieldError id={`challenge-${attribute.name}-error`}>{errors[attribute.name]}</FieldError>
        </div>
      ))}
      <div className="grid gap-2">
        <Button type="submit" disabled={snapshot.pending} className="h-11 w-full">
          {snapshot.pending ? (
            <>
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              Updating Password…
            </>
          ) : (
            "Update Password"
          )}
        </Button>
        <Button type="button" variant="outline" onClick={cancelChallenge} className="h-11 w-full">
          Cancel
        </Button>
      </div>
      {snapshot.pending ? (
        <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
          Updating your password…
        </p>
      ) : null}
    </form>
  )
}
