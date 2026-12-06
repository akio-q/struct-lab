"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import { AuthLink as Link } from "@/components/auth/auth-link"
import { CheckCircle2, Loader2, LogOut, RefreshCw, Users } from "lucide-react"
import { LoginForm } from "@/components/auth/login-form"
import { NewPasswordForm } from "@/components/auth/new-password-form"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card"
import { useAuth } from "@/hooks/use-auth"
import { isCognitoConfigured } from "@/lib/config"

const subscribeHydration = () => () => {}
const clientReady = () => true
const serverReady = () => false

/** No credential form exists in server HTML or before its React submit handler is attached. */
export function LoginFlow() {
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady)
  if (!hydrated)
    return (
      <Card className="min-w-0 border border-border/70 bg-panel/80 ring-0">
        <CardHeader>
          <h2 className="text-lg font-medium">Sign In</h2>
        </CardHeader>
        <CardContent>
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            Preparing sign-in…
          </p>
          <noscript>
            <p className="mt-3 text-sm text-muted-foreground">
              JavaScript is required for teacher sign-in. The playground is still available.
            </p>
          </noscript>
        </CardContent>
      </Card>
    )
  // Browser-only, on render after hydration; no import-time validation or network probe.
  if (!isCognitoConfigured())
    return (
      <Card className="min-w-0 border border-border/70 bg-panel/80 ring-0">
        <CardHeader>
          <h2 className="text-lg font-medium">Sign-In Unavailable</h2>
        </CardHeader>
        <CardContent>
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            Teacher sign-in is unavailable for this deployment. Contact the site administrator. The
            playground is still available.
          </p>
        </CardContent>
      </Card>
    )
  return <AuthPanel />
}

function AuthPanel() {
  const { snapshot, actions } = useAuth()
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStatus = useRef<string | null>(null)
  const refreshOperation = useRef<symbol | null>(null)
  const canRetry =
    (snapshot.status === "recoverable-failure" && snapshot.error.recovery === "retry-refresh") ||
    (snapshot.status === "expired" && snapshot.recovery === "retry-refresh")
  const canSignIn =
    snapshot.status === "unauthenticated" ||
    (snapshot.status === "recoverable-failure" && snapshot.error.recovery === "fresh-sign-in") ||
    (snapshot.status === "expired" && snapshot.recovery === "fresh-sign-in")
  const error =
    snapshot.status === "recoverable-failure" || snapshot.status === "expired"
      ? snapshot.error?.message
      : undefined
  const renewalNotice =
    snapshot.status === "expired" && snapshot.reason === "access-expired"
      ? "Your session has expired. Try renewing it to continue."
      : "Your session needs renewal before it can be used again."
  const title =
    snapshot.status === "new-password-required"
      ? "Set a New Password"
      : snapshot.status === "authenticated"
        ? "Signed In"
        : snapshot.status === "refreshing"
          ? "Renewing Session…"
          : snapshot.status === "signing-in"
            ? "Signing In…"
            : snapshot.status === "forbidden"
              ? "Access Denied"
              : canRetry
                ? "Session Needs Renewal"
                : "Sign In"

  useEffect(() => {
    const hasFormNotice = canSignIn && (error !== undefined || snapshot.status === "expired")
    if (
      previousStatus.current !== null &&
      previousStatus.current !== snapshot.status &&
      !hasFormNotice
    )
      heading.current?.focus()
    previousStatus.current = snapshot.status
  }, [snapshot.status, canSignIn, error])

  function logout() {
    refreshOperation.current = null
    actions.logout()
  }

  function retryRefresh() {
    if (!canRetry || refreshOperation.current !== null) return
    const identity = Symbol()
    refreshOperation.current = identity
    // The snapshot, never an action completion, selects the next screen.
    void actions
      .retryRefresh()
      .catch(() => {})
      .finally(() => {
        if (refreshOperation.current === identity) refreshOperation.current = null
      })
  }

  return (
    <Card className="min-w-0 border border-border/70 bg-panel/80 shadow-[0_24px_80px_-48px_rgba(0,0,0,0.9)] ring-0">
      <CardHeader className="border-b border-border/60 pb-4">
        <h2
          ref={heading}
          id="auth-panel-title"
          tabIndex={-1}
          className="rounded-sm text-lg font-medium tracking-[-0.01em] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
        >
          {title}
        </h2>
        <CardDescription>
          {snapshot.status === "new-password-required"
            ? "Choose a replacement password and provide only the details requested below."
            : "Your session stays in this browser tab. If it expires, you may need to renew it or sign in again. Signing out or reloading clears it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-4">
        {canSignIn ? (
          <LoginForm
            key={snapshot.status}
            signIn={actions.signIn}
            error={
              error ??
              (snapshot.status === "expired"
                ? "Your local session has ended. Sign in again."
                : undefined)
            }
          />
        ) : snapshot.status === "new-password-required" ? (
          <NewPasswordForm
            snapshot={snapshot}
            completeNewPassword={actions.completeNewPassword}
            cancelChallenge={actions.cancelChallenge}
          />
        ) : (
          <div className="grid gap-4">
            <div
              role="status"
              aria-live="polite"
              className="grid gap-2 text-sm text-muted-foreground"
            >
              {snapshot.status === "authenticated" ? (
                <>
                  <CheckCircle2 aria-hidden="true" className="size-6 text-success" />
                  <p>
                    You’re signed in on this browser tab. You can request the student listing,
                    return to the playground, or sign out. The service checks listing access.
                  </p>
                </>
              ) : snapshot.status === "signing-in" || snapshot.status === "refreshing" ? (
                <p>
                  {snapshot.status === "signing-in"
                    ? "Checking your sign-in details…"
                    : "Renewing your session…"}
                </p>
              ) : snapshot.status === "forbidden" ? (
                <p>Access is not available. Contact your administrator if you need help.</p>
              ) : (
                <p>
                  {error ?? renewalNotice}
                  {canRetry ? " You can also sign out and sign in again." : null}
                </p>
              )}
            </div>
            {snapshot.status === "signing-in" || snapshot.status === "refreshing" ? (
              <Button disabled className="h-11 w-full">
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                {snapshot.status === "signing-in" ? "Signing In…" : "Renewing Session…"}
              </Button>
            ) : null}
            {canRetry ? (
              <Button type="button" onClick={retryRefresh} className="h-11 w-full">
                <RefreshCw aria-hidden="true" />
                Retry Renewal
              </Button>
            ) : null}
            {snapshot.status === "authenticated" ? (
              <>
                <Button asChild className="h-11 w-full">
                  <Link href="/admin/students">
                    <Users aria-hidden="true" />
                    View Students
                  </Link>
                </Button>
                <Button asChild variant="outline" className="h-11 w-full">
                  <Link href="/">Back to playground</Link>
                </Button>
              </>
            ) : null}
            <Button type="button" variant="outline" onClick={logout} className="h-11 w-full">
              <LogOut aria-hidden="true" />
              {snapshot.status === "signing-in" ? "Cancel Sign-In" : "Sign Out"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
