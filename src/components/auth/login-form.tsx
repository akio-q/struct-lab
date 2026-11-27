"use client"

import { useRef, type FormEvent } from "react"
import { ArrowRight } from "lucide-react"
import { FieldError, FormNotice, useSensitiveForm } from "@/components/auth/auth-form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { AuthActions } from "@/lib/auth/runtime-types"

export function LoginForm({ signIn, error }: { signIn: AuthActions["signIn"]; error?: string }) {
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const { formRef, errors, unexpectedError, validate, clearError, submit, isSubmitting } =
    useSensitiveForm()

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting()) return
    const email = emailRef.current?.value.trim() ?? ""
    const password = passwordRef.current?.value ?? ""
    const errors: Record<string, string> = {}
    if (email === "") errors.email = "Enter your email address."
    if (password === "") errors.password = "Enter your password."
    if (!validate(errors)) return
    // Capture once, clear the DOM immediately, and never transform the password.
    if (passwordRef.current) passwordRef.current.value = ""
    submit(() => signIn(email, password))
  }

  return (
    <form
      ref={formRef}
      aria-labelledby="auth-panel-title"
      noValidate
      onSubmit={onSubmit}
      className="grid gap-5"
    >
      <FormNotice
        message={unexpectedError ? "Sign-in could not be completed. Try signing in again." : error}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {Object.keys(errors).length ? "Review the highlighted fields before signing in." : ""}
      </p>
      <div className="grid gap-1.5">
        <label htmlFor="login-email" className="text-sm font-medium">
          Email address
        </label>
        <Input
          ref={emailRef}
          id="login-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? "login-email-error" : undefined}
          onChange={() => clearError("email")}
          className="h-11"
        />
        <FieldError id="login-email-error">{errors.email}</FieldError>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="login-password" className="text-sm font-medium">
          Password
        </label>
        <Input
          ref={passwordRef}
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={Boolean(errors.password)}
          aria-describedby={
            errors.password ? "login-password-hint login-password-error" : "login-password-hint"
          }
          onChange={() => clearError("password")}
          className="h-11"
        />
        <p id="login-password-hint" className="text-xs text-muted-foreground">
          Enter your password exactly as provided. Pasting is supported.
        </p>
        <FieldError id="login-password-error">{errors.password}</FieldError>
      </div>
      <Button type="submit" className="h-11 w-full">
        Sign In <ArrowRight aria-hidden="true" />
      </Button>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Leaving clears entered form values. Your sign-in session is not saved to browser storage.
      </p>
    </form>
  )
}
