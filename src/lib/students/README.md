# Route-scoped student listing — P5-06.3 / P5-06.4 consumer contract

`listing-controller.ts` is a private route-scoped external store, not a document authentication
owner or global store. `useStudentListing()` is its only intended React-facing facade. The
authenticated adapter's [publication contract](../api/README.md) remains authoritative; the
controller never calls the token-taking transport or acquires/reads credentials. The backend alone
authorizes listing; `teacherHint` is never consulted.

The backend contract is pinned to `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`,
`docs/frontend-integration.md`. P5-06.4 adds the protected `/admin/students` route/UI and the
authenticated **View Students** navigation. It adds no search, sorting, export, editing, deletion,
authentication flow, dependency or persistence.

## Ownership and initial-load policy

- `createStudentListingController()` is pure. Imports, construction, subscriptions and snapshot
  reads do not initialize authentication or send requests. `getServerSnapshot()` always returns
  the same frozen `{ status: "idle", rows: [], hasMore: false }`, even if a browser store has data.
- `activate()` explicitly acquires the browser runtime, registers invalidation **before** any
  asynchronous work, observes sanitized authentication state and returns an activation-specific
  cleanup. It has one route owner. Calling it again while active is a no-op and returns no ownership.
  An old cleanup cannot retire a later activation.
- Activation schedules **one** guarded microtask to call `loadInitial()`. It loads only if the same
  activation/epoch remains current and authentication is usable. This coalesces React Strict Mode's
  synchronous setup-cleanup-setup; it is not an authentication-snapshot-driven request effect.
- If activation starts unauthenticated or already refreshing, no GET is automatically started on
  a later authentication transition. Usable authentication then exposes `idle`; `loadInitial()`
  is an explicit action. A newly mounted route with an authenticated session loads once normally.
- Cleanup synchronously retires work, clears rows/cursors/errors and removes both runtime
  subscriptions. It aborts supported listing transport but does **not** log out, destroy the document
  runtime or cancel a shared SDK refresh. No route data is retained for remount. Network cancellation
  cannot undo a request already dispatched before cleanup.

The hook owns one pure controller through a lazy `useState` initializer and activates it in a stable
post-hydration effect. `useSyncExternalStore` reads the controller directly; there is no independent
React copy of protected rows. Re-renders neither create another owner nor start another request.
Strict Mode can call the pure initializer twice; unused instances have no resources or data.

## Complete React-facing interface

`useStudentListing()` returns a stable, frozen `{ snapshot, actions }`. Actions keep their identities
across all state changes and return `void`, never an adapter result or ticket.

Every immutable snapshot contains:

- `status` — one of the states below.
- `rows: readonly StudentListingRow[]` — each frozen row contains exactly `studentId`, `fullName`,
  `group`, `createdAt`, plus a controller-owned `rowKey` for React rendering.
- `hasMore: boolean` — pagination availability, not an opaque cursor.
- Only `error` status additionally contains a frozen `error: { kind, status }` and `retryable` flag.
  Kind is the adapter's sanitized API/browser-error kind; status is HTTP status or null. No raw
  messages, gateway bodies, causes, response headers or authentication errors are exposed.

Loaded count is `snapshot.rows.length`. Busy is derived from `loading-initial`, `loading-more`,
`refreshing` or `recovering`; no duplicate count/busy state is maintained. Snapshots/arrays/records
are not mutated, and references remain stable until their actual view contents change.

| State                    | Rows/pagination presentation                                        | Applicable UI actions                                               |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `idle`                   | Neutral, no rows/cursor                                             | `loadInitial` after usable browser activation                       |
| `unauthenticated`        | Cleared                                                             | Existing sign-in navigation (P5-06.4); no listing action            |
| `loading-initial`        | No accepted rows                                                    | `cancel`, `restart` if authentication remains usable                |
| `ready`                  | Accepted rows; `hasMore` reflects last cursor                       | `loadMore` if available; `restart`                                  |
| `loading-more`           | Preserve accepted rows and cursor while authentication is usable    | `cancel`, `restart`                                                 |
| `empty-more`             | Zero rows, non-null cursor; **not final empty**                     | `loadMore`, `restart`                                               |
| `empty`                  | Zero rows, terminal null cursor                                     | `restart`                                                           |
| `error`                  | Preserve accepted incremental rows/cursor; initial errors have none | `retry` only when retryable; explicit `restart`                     |
| `refreshing`             | Public rows/count and pagination suppressed                         | No new listing/renewal action; `cancel` may retire own pending work |
| `auth-recovery-required` | Cleared; local expiry or recoverable renewal failure                | `retryRenewal`                                                      |
| `recovering`             | Cleared, explicit renewal pending                                   | `cancel` (does not cancel shared SDK work)                          |
| `auth-required`          | Cleared; fresh sign-in required                                     | Existing sign-in navigation; no renewal action                      |
| `forbidden`              | Cleared; backend-derived denial                                     | No refresh or listing action                                        |

Complete stable actions are `loadInitial`, `loadMore`, `retry`, `restart`, `retryRenewal`, `cancel`.
Invalid/duplicate actions are no-ops. `loadInitial` is valid only before an accepted initial page,
with no active operation/error and usable authentication. `restart` clears and retires the old
listing before requesting page one; it is allowed only while authentication is usable. `cancel`
settles quietly and preserves an ordinary incremental request's already accepted rows/cursor.
Cancelled/obsolete adapter outcomes do not become visible transport errors or trigger retries.

## Pagination and explicit API retry

Page size is fixed at **20**. Page one omits cursor. Load more forwards the last accepted opaque
cursor unchanged; records and cursor are committed atomically. Only `nextCursor === null` ends
pagination. Empty initial/intermediate/terminal pages are valid; an empty terminal page never erases
existing rows. No automatic fetch-all, cursor decoding/normalization, sorting or deduplication occurs.
Repeated student IDs and names remain separate returned rows. Monotonic route-local `rowKey`s are
stable across incremental updates and contain no cursor, session, epoch or page identity.

At most one logical operation is active per controller. Initial/Load more/retry/recovery actions
reserve it synchronously before notifying subscribers, preventing duplicate same-tick dispatch.
Failed incremental requests leave the accepted cursor unchanged. Eligible explicit retry uses the
exact failed first/incremental page parameters. Network, timeout, 429 and 5xx failures permit it;
configuration, validation, malformed-success and other HTTP failures do not. No automatic retries,
backoff, periodic requests or response-driven refresh exist in this controller. The adapter alone
owns its previously approved at-most-one first-401 replay; 403 never triggers renewal.

**Retry-After limitation:** the adapter exposes no response headers. This controller cannot read or
honor an unavailable `Retry-After` value and invents none. Any transport-contract expansion requires
separate approval. Retry here is an explicit user action, not a claimed header-aware retry policy.

## Guarded publication and synchronous retirement

After awaiting the adapter, the controller checks active route ownership, lifecycle epoch, exact
operation identity and cancellation. It then reads the opaque ticket with
`readStudentsPageForPublication`. It rechecks lifetime after this call because a capability check
can synchronously publish expiration or retire authentication. Accepted rows/cursor are then
committed directly to the store in the same synchronous stack: **no await, deferred callback or
queued React setter** intervenes. Tickets are never kept in state, action results or the hook.

A null/forged/unusable ticket clears the listing and settles loading without another GET. An
unexpected validator exception also fails closed. Stale responses/errors from old operations,
activations or authentication lifecycles cannot publish or overwrite newer work.

Runtime invalidation advances the epoch, retires operation identity, clears rows/cursor/progress,
errors and retry information, and commits/notifies a safe cleared snapshot **before** aborting old
work. Reentrant abort/state observers therefore see cleared current state. Old cleanup affects
only its captured activation/operation. Subscriptions stay active throughout the route lifetime,
including after the adapter has cleaned up a completed GET.

Sanitized auth-state subscriptions additionally handle local access expiry and recoverable refresh
failure, which need not retire a runtime generation. Both conservatively clear all listing data.
During an active refresh, accepted pages/cursor may remain **private**, but the public snapshot is
`refreshing` with empty rows and `hasMore: false`. On successful same-lifecycle refresh they can
resume presentation and an existing adapter replay may finish; no new automatic GET is initiated.
On failure/expiry/retirement they are discarded, not restored from a cache.

P5-06.5c-F2 generalizes F1's marker to a durable **Protected Data Invalidation Epoch**, distinct from this controller's lifecycle
epoch, operation identity and the runtime's generation/revision. The controller tracks it for the
entire active route lifetime and checks it **before** snapshot-reference equality. Nested recovery
can obscure failure or renewable expiry snapshots, but cannot obscure this boundary. A newly observed marker is recorded
as processed before clearing: retire the operation, advance lifecycle epoch, discard rows/cursor,
loaded progress/errors/retry information, commit the safe current view, then abort captured old work.
Duplicate/outer notifications and old abort cleanup cannot repeat that boundary against newer work
or a replacement activation. An unchanged visible view need not emit another state notification.

Successful external recovery leaves the controller idle with no automatic GET; the next eligible
explicit listing starts at page one. Controller-owned explicit recovery retains its existing
one-first-page restart on success. The six original two-order regressions and targeted reentrant
cleanup tests are in `recovery-failure.test.ts`; hook coverage also checks Strict Mode and sanitized
facades. See [the checkpoint record](../../../docs/p5-06-5c-f1.md).

**A-09 correction:** the original two-order diagnostic showed an earlier subscriber could hide
renewable `expired` behind nested `refreshing`, restoring old rows/cursor after recovery. The runtime
now establishes the shared durable boundary once per current credential identity before any expiry
observer. Timer, point-of-use and actual-expiry detection before new renewal all converge on it.
Repeated reads of that expired identity do not rotate it or retire recovery started afterward.
An already valid refresh flight crossing old-token expiry and ordinary near-expiry renewal are not
new invalidation events. Accepted rows may resume only across these benign refreshes, not a processed
failure/expiry boundary. A listing operation that itself discovers actual expiry retires; its already
requested runtime renewal may continue, but old pagination cannot be adopted by a new operation.
Permanent `renewable-expiry.test.ts` and hook coverage verify these distinctions, first-page restart,
new-operation ownership and reentrant abort cleanup. Original evidence and historical F1 records
are preserved; see [F2 evidence](../../../docs/p5-06-5c-f2.md). No shipped synchronous UI trigger,
backend bypass, cross-account disclosure or live impact has been established.

Explicit `retryRenewal` calls only the existing sanitized runtime `retryRefresh` action. Duplicate
recovery actions are blocked. Success starts page one only after rechecking current lifecycle and
operation; failure requires another explicit eligible action or fresh sign-in. Logout, replacement,
unmount or cancellation prevents a late recovery completion from starting a GET. No new auth flow,
refresh loop, token-expiry algorithm or authentication deadline is introduced.

## Exact P5-06.4 UI obligations

1. Use **one** `useStudentListing()` owner inside the route's client subtree. Do not initialize it
   from root layout/public routes or fetch during render. Keep the server/hydration shell neutral;
   never pass records, cursors, tickets or private runtime state through SSR props/RSC.
2. Render only the hook's **current** snapshot; do not copy rows into independent React state,
   persistent caches, URLs, storage, logs or telemetry. During `refreshing`, `recovering`, expiry,
   forbidden, sign-in-required and unauthenticated states, suppress protected content. Never gate
   authorization on `teacherHint`. Previously captured immutable snapshots cannot be revoked.
3. Use `row.rowKey`, not student ID/name or array position, as the row-instance React key. Render
   names/groups as normal escaped text, never raw HTML. Do not sort/filter/deduplicate this scan.
4. Respect the action/state table. Disable duplicate work while busy; distinguish nonterminal
   empty from terminal empty; preserve accepted rows during usable incremental loading/errors.
   Use fixed safe error/recovery copy, without inventing gateway detail or Retry-After information.
5. Do not add an effect that calls load/retry on every auth/view transition. Activation already owns
   one guarded initial attempt; later retries/restarts/recovery are explicit actions.
6. Apply accessible table/heading semantics, labelled controls, polite async status announcements,
   visible keyboard focus, long-text handling and reduced-motion behavior in the implemented UI.
   P5-06.4 implemented this route, its RSC/prefetch-safe neutral shell and its synthetic browser
   integration; later audit hardening and operator-reported manual acceptance are recorded in
   the [P5-06 acceptance record](../../../docs/p5-06-acceptance.md).

## Verification and unresolved gates

Controller/hook tests distinguish mocked adapter edge outcomes from real-runtime + actual
authenticated-adapter + low-level-client synthetic transport scenarios. They cover controlled
publication gaps, reentrant expiration, cursor forwarding, logout/renewal/replay races, Strict Mode,
SSR/hydration, listener cleanup and fail-closed persistent-storage/network guards. They are not live
authorization, Cognito renewal, actual BFCache or deployed CORS evidence.

P5-06 implementation is complete with qualified operator-reported local manual acceptance
of teacher listing and renewal. Multiple-page live pagination and independent capture of the
offline failure request remain unverified. CR-1 (clock-rollback credential usability) is
unresolved and operator-deferred to P5-08 as a mandatory production release gate; the
shipped controller's expired state still requires explicit renewal. A-05 Retry-After/backoff,
live `NEW_PASSWORD_REQUIRED` and actual BFCache (mandatory release gate) remain P5-08;
minimatch and array reduced-motion hydration warning → **P5-07** (next); gateway CORS →
**P5-08/P5-09**; Vercel Node 24 and deployed device tracking → **P5-09**.
See the [P5-06 acceptance record](../../../docs/p5-06-acceptance.md) for the
independent-review limitations. AWS remains Free Plan.
Production release is not authorized. Memory-only clearing does not prevent active XSS, guarantee
physical zeroization or browser-frame erasure, cancel all SDK transport, or remotely revoke JWTs.
