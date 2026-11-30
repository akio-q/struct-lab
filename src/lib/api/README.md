# Authenticated student listing — internal boundary (P5-06.2)

`authenticated-students.ts` connects the private per-document Authentication Runtime to
`listStudents(accessToken, options)`. It is **not** a controller, React hook, UI action, page,
authorization gate or authentication flow. Only the private listing controller consumes it.
No public route initializes authentication through this module. Imports and adapter
construction are side-effect-free; execution without a browser fails without creating a runtime,
loading the SDK or making a request.

The contract remains pinned to backend `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`,
`docs/frontend-integration.md`. The generic client sends one request per invocation, with no retries. Public
health and registration remain independent of authentication. The backend alone authorizes the
list; `teacherHint` is never consulted.

## Internal interface and outcomes

- `listAuthenticatedStudents(options?)` accepts the existing `ListStudentsOptions` and resolves
  an `AuthenticatedStudentsResult`. Inputs are captured once; the initial GET and replay use the
  same limit, opaque cursor and timeout. The shared validator preserves the low-level limit and
  cursor semantics (including forwarding an empty string for the backend to reject).
- The protected adapter additionally requires a finite positive `timeoutMs` no greater than
  `2_147_483_647`, a browser timer's maximum duration. The default is the existing 10 seconds.
  Public API timeout behavior is not changed.
- `kind: "page"` is an opaque `GuardedStudentsPage`, **not a bare data page**. Enumeration exposes
  only `kind`; JSON is redacted. Private weak-map membership authenticates the ticket.
- `cancelled` / `obsolete` mean discard. `auth-recovery-required` requires explicit authentication
  recovery; it never automatically retries. `auth-required` requires fresh sign-in (including
  expired/terminal sessions). `forbidden` is the backend-derived authorization outcome.
- `failure` contains a sanitized `error: { kind, status }`. A current transient HTTP failure may
  also carry `retryAfterMs` **beside** `error`, for the controller only. Neither raw headers nor
  gateway messages/bodies, credentials, causes or runtime identities are returned.
- `createAuthenticatedStudentsAdapter` is an internal dependency-injection seam for deterministic
  tests, not a UI capability or a new runtime owner.

## Acquisition, lifetime and replay

Only an observable HTTP 429 or 500–599 on the protected `GET /admin/students` error path
is eligible for `Retry-After` metadata. The client reads the browser-visible header at response
receipt, before consuming the error body. Unsigned decimal seconds become milliseconds; a valid
HTTP-date (including the two obsolete wire formats) becomes a delay relative to the browser's
wall clock at receipt. This assumes an accurate client clock for absolute dates; past dates and
zero seconds give a valid zero. The controller subsequently measures waits by monotonic elapsed time.

The optional field is absent for a missing, malformed or unreadable header, a safe nonnegative
integer for a representable delay, or `"beyond-range"` for a valid delay too large to represent
safely. A missing hint is not a zero instruction, and overflow is not truncated. Header or
error-body read failure does not replace a known HTTP status. The adapter suppresses metadata
from obsolete failures, including a superseded credential revision. React receives no wire value
or delay. Deployed header emission and browser readability of a present header are **not verified**;
exposure configuration is separate.
Public health has no such policy; registration `POST /students` remains single-shot per submission.

Each invocation owns a private operation identity. Runtime invalidation, sanitized-state and caller
abort listeners are registered **before** acquisition. Retirement settles the caller immediately,
aborts its supported GET transport and removes its listeners/deadline. It does not destroy the
document runtime or cancel a shared SDK refresh. Late fulfillment/rejection and old timer cleanup
cannot revive work or affect another operation.

Acquisition and rejected-credential renewal use only runtime capabilities. The runtime retains
authority over the safety window, clock drift, generation, revision and authentication deadlines.
A delayed unusable initial capability permits **one** reacquisition within the still-valid
operation; a second unusable capability ends it. There is no reacquisition loop after first-401
renewal. Access-token reads are synchronous, immediately adjacent to transport invocation; no
copied token is retained in adapter state, results or callbacks.

An observable first HTTP 401 calls `credentials.renewRejected(requestIdentity)` once, allowing
same-generation delayed rejections to join an appropriate flight or reuse a newer revision. A
successful replacement permits one replay. A second observable 401 conditionally invalidates
only the replay's still-current identity as expired. Current 403 conditionally invalidates as
forbidden without refresh. Expected self-invalidation preserves its required sanitized outcome;
unrelated retirement still wins. Obsolete 403/second-401 results cannot invalidate newer credentials.

Per adapter invocation the budget is **one initial GET plus at most one 401-driven replay**, not a bound on the SDK's
separately accepted internal transport retries. No other HTTP, transport, validation, configuration
or response-shape failure triggers response-driven refresh or replay.

Recoverable runtime failure is latched synchronously for every pending listing operation,
including operations still awaiting their first response. New listing calls also refuse automatic
acquisition from that blocked recovery state. This prevents sequential automatic renewals after
a failed shared flight. Explicit recovery remains a separate user action; old operations stay
retired even if it later succeeds. Terminal refresh failure retains the runtime's fresh-sign-in
semantics.

P5-06.5c-F2 generalizes F1's single marker to the **Protected Data Invalidation Epoch**, captured
**before acquisition**. Existing state notifications compare it even if nested recovery has hidden
`recoverable-failure` or renewable `expired`. The same
check guards acquisition/reacquisition, post-await consumption, dispatch (including after the
capability read), body/transport completion, first-401 renewal, replay and ticket creation.
A changed boundary settles old work as `auth-recovery-required` while the runtime still reports
blocked recovery, or `obsolete` once recovery has progressed. Cancellation/document/deadline
precedence and prompt listener/timer cleanup remain intact; retiring a consumer never cancels
another consumer's legitimate shared renewal. New post-boundary operations can join explicit
recovery under the existing policy. No pre-failure work can initiate an extra renewal or replay.

An operation that first detects actual expiry was captured before the newly established boundary
and retires as `obsolete`: it cannot recapture the epoch, reacquire in a loop or replay an old cursor.
If detection happens inside requested acquisition/first-401 renewal, the runtime still fulfills that
already requested single on-demand flight. It does not need a second renewal action. A legitimate
new post-boundary operation may join that flight or acquire from renewable expired state. If expiry
is detected synchronously during a capability read before dispatch, no automatic renewal starts.
Controller data stays cleared; subsequent eligible listing uses a new first-page operation.

**CR-1:** identity currentness alone does not establish usability. Once the runtime observes
expiry, rolling the wall clock back cannot revive that lease. The backend's JWT expiry remains
authoritative. See the [P5-08 offline acceptance](../../../docs/p5-08-acceptance.md) and the
[original P5-06 finding](../../../docs/p5-06-acceptance.md).

Each GET has its own bounded deadline covering fetch, error/success body consumption and result
delivery. Both wall and monotonic elapsed time are checked on completion; delayed timer delivery
cannot authorize late status processing. Cancellation, retirement and expiry beat late responses.
The existing client's known-status preservation for unreadable error bodies remains intact: a
timely malformed/empty/unreadable 401 can renew, and a timely unreadable 403 is still forbidden.
A CORS-hidden response is a network failure, not an observable 401. No public timeout changes
or authentication-deadline extensions were introduced.

## P5-06.3 publication obligation

After awaiting a result, the controller must first check **its own** operation/current-request
identity. For a `page` result, call `readStudentsPageForPublication(result)` **synchronously
immediately before the actual state commit**, with no await or deferred work between validation
and commit. Null means discard. If the commit is queued, revalidate inside that queued commit,
not merely before scheduling it. Do not expose the ticket or private capabilities to React.

The guard checks the completed operation, caller cancellation, owning browser document, runtime
credential identity and capability usability. It remains meaningful after normal adapter cleanup
without retaining listeners or timers. Logout, replacement generation/revision, refresh blocking
or entering the runtime safety window prevents later publication. A forged/serialized ticket
cannot retrieve data. Projected pages/arrays/records are frozen; students have exactly
`studentId`, `fullName`, `group`, `createdAt`. Cursors remain unchanged; empty pages with non-null
cursors are valid, and **only null** terminates pagination. No stable ordering is assumed.

The private WeakMap entry also captures the Protected Data Invalidation Epoch and checks equality
around credential usability validation. A pre-failure/pre-expiry ticket stays unpublishable after recovery,
without keeping listeners/timers alive. The marker is not a ticket property or serialized result.

The controller must own an abort signal for each operation, abort obsolete consumers, subscribe to
the existing synchronous runtime invalidation boundary and clear already-published records/cursors
on retirement/forbidden. A ticket is a point-of-publication check, not automatic revocation of a
previously read page or a substitute for clearing controller state. Keep records/cursors only in
private browser memory, never persistence, URLs, SSR props or RSC. Render untrusted student text
with framework escaping, never raw HTML. The controller and admin UI were implemented in later
P5-06 checkpoints.

The P5-06.3 route-scoped controller and React hook now implement this consumption boundary without
changing the adapter. See the [P5-06.4 UI consumer contract](../students/README.md) for activation,
synchronous clearing, guarded commits, recovery and mandatory render gating. The admin UI is now wired.

## Evidence and limitations

The adapter unit suite covers preflight, lazy browser execution, bounded capability hand-off,
cleanup and sanitization. The separate runtime integration suite exercises the **real runtime**
and low-level client with controlled synthetic attempts, clocks, promises and HTTP bodies.
Unmatched transports and persistent-storage accesses fail closed. Existing actual-SDK tests
remain separate evidence; synthetic tests do not demonstrate live Cognito/backend authorization.

Admin-route integration and audit hardening are implemented; A-07's browser redirect
comparison remains scenario-limited. [P5-06](../../../docs/p5-06-acceptance.md) records qualified
operator observations of listing and renewal from a local frontend. That checkpoint did not
verify multiple live pages or independently capture offline failure traffic. The
[P5-08 record](../../../docs/p5-08-acceptance.md) scopes CR-1 to deterministic offline verification
and A-05 to offline and guarded synthetic-browser verification. Neither is waived.

[P5-09 manual acceptance](../../../docs/p5-09-acceptance.md#live-functional-acceptance) confirms
live multi-page pagination: 20 records on page one and 1 on page two. It adds no live wire-level
cursor assertion or broader authorization coverage. P5-08's native Chromium BFCache and live
password-challenge evidence retain their qualified scopes. AWS remains on the Free Plan;
final production release is not authorized.

Memory-only capability checks do not prevent active XSS or guarantee physical zeroization.
Transport abort and authentication retirement cannot cancel every SDK/network operation or revoke
issued JWTs. Existing browser and test-server guards are unchanged and are not universal egress
sandboxes; see the historical [P5-06 acceptance record](../../../docs/p5-06-acceptance.md)
and historical [P5-05 acceptance record](../../../docs/p5-05-acceptance.md).
