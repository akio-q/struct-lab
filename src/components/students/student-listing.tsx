"use client"

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react"
import { ArrowDown, Loader2, LogOut, RefreshCw, Users } from "lucide-react"
import { AuthLink as Link } from "@/components/auth/auth-link"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { useAuth } from "@/hooks/use-auth"
import { useStudentListing } from "@/hooks/use-student-listing"
import type { AuthSnapshot } from "@/lib/auth/runtime-types"
import { isApiConfigured, isCognitoConfigured } from "@/lib/config"
import type { StudentListingError, StudentListingSnapshot } from "@/lib/students/listing-controller"

const subscribeHydration = () => () => {}
const clientReady = () => true
const serverReady = () => false
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
})
const countFormat = new Intl.NumberFormat("en")

function ListingShell({ children }: { children: ReactNode }) {
  return (
    <Card className="min-w-0 border border-border/70 bg-panel/80 ring-0">
      <CardHeader className="border-b border-border/60">
        <h2 className="text-lg font-medium">Registered Students</h2>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** No config check, auth subscription, listing owner or interactive control before hydration. */
export function StudentListing() {
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady)
  if (!hydrated)
    return (
      <ListingShell>
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          Preparing student listing…
        </p>
        <noscript>
          <p className="mt-3 text-sm text-muted-foreground">
            JavaScript is required for student listing. The playground is still available.
          </p>
        </noscript>
      </ListingShell>
    )
  if (!isCognitoConfigured() || !isApiConfigured())
    return (
      <ListingShell>
        <h3 className="font-medium">Listing Unavailable</h3>
        <p role="status" aria-live="polite" className="mt-2 text-sm text-muted-foreground">
          Student listing is unavailable for this deployment. Contact the site administrator. The
          playground is still available.
        </p>
      </ListingShell>
    )
  return <ActiveListing />
}

function errorMessage(error: StudentListingError): string {
  if (error.kind === "configuration")
    return "Student listing is unavailable. Contact the site administrator."
  if (error.kind === "network")
    return "Could not reach the service. Check your connection, then retry."
  if (error.kind === "timeout") return "The request timed out. Retry when you’re ready."
  if (error.kind === "invalid-response")
    return "The response could not be read safely. Refresh the listing or contact the site administrator."
  if (error.kind === "http" && error.status === 429)
    return "The service is busy. Wait a moment before retrying."
  if (error.kind === "http" && error.status !== null && error.status >= 500)
    return "The service is temporarily unavailable. Retry when you’re ready."
  return "The listing could not be loaded. Refresh the listing or contact the site administrator."
}

function transientProblem(error: StudentListingError): string {
  if (error.kind === "network") return "Could not reach the service."
  if (error.kind === "timeout") return "The request timed out."
  if (error.kind === "http" && error.status === 429) return "The service is busy."
  if (error.kind === "http" && error.status !== null && error.status >= 500)
    return "The service is temporarily unavailable."
  return "The listing could not be loaded."
}

/** Fixed, countdown-free copy derived only from the controller's safe phase. */
function retryPhaseMessage(snapshot: StudentListingSnapshot): string | null {
  const lead = (text: string) =>
    snapshot.status === "error" ? `${transientProblem(snapshot.error)} ${text}` : text
  switch (snapshot.retryPhase) {
    case "waiting":
      return lead("Retry will become available after the required wait.")
    case "retry-ready":
      return lead("Retry is available for this page.")
    case "exhausted-wait":
      return lead("Retry attempts are exhausted. Refresh will become available after a final wait.")
    case "restart-ready":
      return lead("Retry attempts are exhausted. Refresh to start again from the first page.")
    case "extended-wait":
      return lead(
        "The service requires a longer wait than this page can represent. Contact the site administrator.",
      )
    case "renewed-but-waiting":
      return "Your session was renewed. Loading will become available after the required wait."
    case "explicit-initial-load-ready":
      return "Your session was renewed. Load the student listing when you’re ready."
    default:
      return null
  }
}

function statusMessage(snapshot: StudentListingSnapshot, auth: AuthSnapshot): string {
  const phase = retryPhaseMessage(snapshot)
  if (phase) return phase
  switch (snapshot.status) {
    case "idle":
      return "Ready to load the student listing."
    case "unauthenticated":
      return "Sign in with your administrator-managed teacher account to request the student listing."
    case "loading-initial":
      return "Loading students…"
    case "ready":
      return `${countFormat.format(snapshot.rows.length)} records loaded.${snapshot.hasMore ? " More pages are available." : " No more pages are available."}`
    case "loading-more":
      return "Loading more students…"
    case "empty-more":
      return "No records on this page. More pages are available; load the next page to continue."
    case "empty":
      return "No registered students were found. You’ve reached the end of the listing."
    case "error":
      return errorMessage(snapshot.error)
    case "refreshing":
      return "Renewing your session… Student records are hidden until renewal finishes."
    case "auth-recovery-required": {
      if (auth.status === "recoverable-failure" && auth.error.recovery === "retry-refresh")
        return `${auth.error.message} You can also sign out and sign in again.`
      if (auth.status === "expired" && auth.reason === "access-expired") {
        const notice =
          auth.error?.message ?? "Your session has expired. Try renewing it to continue."
        return `${notice} You can also sign out and sign in again.`
      }
      return "Your session needs renewal. Try renewing it to continue, or sign out and sign in again."
    }
    case "recovering":
      return "Retrying session renewal… Student records remain hidden."
    case "auth-required":
      return "Your local session has ended. Sign in again to request the listing."
    case "forbidden":
      return "This session cannot access the listing. Sign out locally, then sign in with another account or contact your administrator."
  }
}

function RegisteredDate({ value }: { value: string }) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return <span>Date unavailable</span>
  return <time dateTime={value}>{dateFormat.format(date)}</time>
}

function ActiveListing() {
  const { snapshot, actions } = useStudentListing()
  const auth = useAuth()
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const previousStatus = useRef<string | null>(null)
  const present =
    snapshot.status === "ready" ||
    snapshot.status === "loading-more" ||
    snapshot.status === "empty" ||
    snapshot.status === "empty-more" ||
    snapshot.status === "error"
  const loading = snapshot.status === "loading-initial" || snapshot.status === "loading-more"
  const renewing = snapshot.status === "refreshing" || snapshot.status === "recovering"
  const retryPhase = snapshot.retryPhase
  // The controller owns admission; the UI only reflects its safe phase. No timers or counters here.
  const canLoad =
    snapshot.status === "idle" &&
    auth.snapshot.status === "authenticated" &&
    (!retryPhase || retryPhase === "explicit-initial-load-ready")
  const refreshAllowed = !retryPhase || retryPhase === "restart-ready"
  const canRetry =
    snapshot.status === "error" &&
    snapshot.retryable &&
    (!retryPhase || retryPhase === "retry-ready")
  const title = snapshot.status === "forbidden" ? "Access Denied" : "Registered Students"

  // Focus metadata only; never retain a previous snapshot or any protected row/DOM subtree.
  useEffect(() => {
    const active = document.activeElement
    // Focus is considered lost when it sits on the document body, on the panel
    // itself, or on an ancestor that encloses the panel (for example the
    // surrounding <main> after a click). Unrelated controls are left alone.
    const focusLost =
      active === document.body ||
      (!present &&
        active !== null &&
        (panel.current?.contains(active) === true || active.contains(panel.current)))
    if (previousStatus.current !== null && previousStatus.current !== snapshot.status && focusLost)
      heading.current?.focus()
    previousStatus.current = snapshot.status
  }, [snapshot.status, present])

  return (
    <Card ref={panel} className="min-w-0 border border-border/70 bg-panel/80 ring-0">
      <CardHeader className="border-b border-border/60">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              ref={heading}
              tabIndex={-1}
              className="scroll-mt-16 rounded-sm text-lg font-medium focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
            >
              {title}
            </h2>
            {present ? (
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                {countFormat.format(snapshot.rows.length)} records loaded · Not a total student
                count
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {present ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={actions.restart}
                disabled={loading || !refreshAllowed}
              >
                <RefreshCw aria-hidden="true" />
                Refresh
              </Button>
            ) : null}
            {auth.snapshot.status !== "unauthenticated" ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={auth.actions.logout}
              >
                <LogOut aria-hidden="true" />
                Sign Out
              </Button>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-5">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex items-start gap-2 text-sm text-muted-foreground"
        >
          {loading || renewing ? (
            <Loader2
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          <p>
            {snapshot.status === "idle" && !canLoad && !retryPhase
              ? "Preparing student listing…"
              : statusMessage(snapshot, auth.snapshot)}
          </p>
        </div>
        {present && snapshot.rows.length > 0 ? (
          <div className="min-w-0">
            <p id="students-scroll-help" className="mb-3 text-xs text-muted-foreground">
              Registration times are in UTC. Scroll horizontally on smaller screens.
            </p>
            <div
              role="region"
              aria-label="Student records"
              aria-describedby="students-scroll-help"
              tabIndex={0}
              aria-busy={snapshot.status === "loading-more"}
              className="max-w-full overflow-x-auto rounded-lg border border-border/70 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
            >
              <table className="w-full min-w-[34rem] table-fixed text-left text-sm">
                <caption className="sr-only">
                  Loaded student records. Registration times in UTC.
                </caption>
                <thead className="border-b border-border/70 bg-white/[0.025] text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-[42%] px-4 py-3 font-medium">
                      Full name
                    </th>
                    <th scope="col" className="w-[23%] px-4 py-3 font-medium">
                      Group
                    </th>
                    <th scope="col" className="w-[35%] px-4 py-3 font-medium">
                      Registered
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {snapshot.rows.map((row) => (
                    <tr
                      key={row.rowKey}
                      className="[contain-intrinsic-size:auto_4rem] [content-visibility:auto]"
                    >
                      <td className="px-4 py-4 align-top [overflow-wrap:anywhere]">
                        <bdi>{row.fullName || "Name unavailable"}</bdi>
                      </td>
                      <td className="px-4 py-4 align-top [overflow-wrap:anywhere] text-muted-foreground">
                        <bdi>{row.group || "Group unavailable"}</bdi>
                      </td>
                      <td className="px-4 py-4 align-top [overflow-wrap:anywhere] text-muted-foreground tabular-nums">
                        <RegisteredDate value={row.createdAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {snapshot.status === "empty" || snapshot.status === "empty-more" ? (
          <Users aria-hidden="true" className="size-8 text-muted-foreground" />
        ) : null}
        <div className="flex flex-wrap gap-2">
          {canLoad ? (
            <Button type="button" className="min-h-11" onClick={actions.loadInitial}>
              Load Students
            </Button>
          ) : null}
          {snapshot.status === "unauthenticated" || snapshot.status === "auth-required" ? (
            <Button asChild className="min-h-11">
              <Link href="/login">Teacher Sign-In</Link>
            </Button>
          ) : null}
          {snapshot.status === "auth-recovery-required" ? (
            <Button type="button" className="min-h-11" onClick={actions.retryRenewal}>
              <RefreshCw aria-hidden="true" />
              Retry Renewal
            </Button>
          ) : null}
          {canRetry ? (
            <Button type="button" className="min-h-11" onClick={actions.retry}>
              Retry
            </Button>
          ) : null}
          {present && snapshot.hasMore && snapshot.status !== "error" && !retryPhase ? (
            <Button
              type="button"
              className="min-h-11"
              onClick={actions.loadMore}
              disabled={loading}
            >
              <ArrowDown aria-hidden="true" />
              {loading ? "Loading More…" : "Load More"}
            </Button>
          ) : null}
          {loading ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={actions.cancel}>
              Cancel Loading
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
