# Private authentication boundary

The [P5-05 record](../../../docs/p5-05-acceptance.md) preserves authentication acceptance with approved
deferrals. The [P5-06 record](../../../docs/p5-06-acceptance.md) records qualified manual acceptance
of listing, expiry and renewal from a local frontend using the live development backend. The
[authenticated listing adapter](../api/README.md), [controller/hook](../students/README.md) and admin
route are implemented.

[P5-08](../../../docs/p5-08-acceptance.md) records the CR-1 fix and deterministic offline acceptance,
qualified manual acceptance of the live password challenge, and six accepted native Chromium BFCache
restorations on a local build with synthetic services and data. [P5-09](../../../docs/p5-09-acceptance.md)
records qualified deployed acceptance. Deployed clock rollback, token renewal and BFCache restoration
remain unverified. CR-1 is not waived, and final production release is not authorized.

## Runtime and UI boundary (P5-05.3)

`auth-store.ts` lazily owns one runtime per browser document. Only a subscription, UI action or internal runtime acquisition creates it; imports and snapshot reads are pure. Server calls never construct a runtime or load the SDK. `useAuth()` uses `useSyncExternalStore` and returns only `{ snapshot, actions }`. The frozen unauthenticated server snapshot is deterministic, including while a browser session exists. Hydration starts from that snapshot before subscribing to client state. Client snapshots and hook results retain their references until their sanitized contents change. There is no root provider or authentication-dependent layout. `/login` and the local sign-out control on `/admin/students` use the authentication hook; the playground and registration remain independent. The internal P5-06.2 listing adapter lazily acquires the runtime only on browser execution and is wired through the route-scoped listing controller.

UI actions are `signIn`, `completeNewPassword`, `cancelChallenge`, `retryRefresh` and immediate local `logout`. Action results contain only completion, obsolescence or a fixed safe error, never a credential. Public snapshots contain only status, safe errors/recovery indicators, missing-attribute descriptors and the **untrusted** teacher hint. They contain no email, canonical username, passwords, submitted/existing attribute values, challenge IDs, SDK/session objects, token identities or revisions. Snapshots/descriptors/errors are frozen; enumeration and JSON expose only this allowlist. All SDK behavior remains inside `cognito-adapter.ts`.

### Transitions

| Event                                                   | Public state                                      | Private lifetime                                          |
| ------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------- |
| Initial document / logout / challenge cancellation      | `unauthenticated`                                 | No retained attempt or session                            |
| Explicit sign-in                                        | `signing-in`                                      | New isolated attempt and generation                       |
| Supported password challenge                            | `new-password-required`                           | Original attempt, sanitized descriptors, bounded lifetime |
| Challenge submission / correctable local failure        | Same challenge with `pending: true` / safe error  | Original deadline is unchanged                            |
| Accepted sign-in, completion or renewal                 | `authenticated`                                   | Current private session and new token revision            |
| On-demand or explicitly forced renewal                  | `refreshing`                                      | One flight; old credentials immediately blocked           |
| Completed eligible transient renewal failure            | `recoverable-failure` with `retry-refresh`        | Preserve attempt, but keep old credentials blocked        |
| Other sign-in failure                                   | `recoverable-failure` with fresh-sign-in recovery | Dispose attempt; no automatic retry                       |
| Local access expiration                                 | `expired`, `access-expired`, `retry-refresh`      | Renewable session remains private; no network activity    |
| Terminal failure / operation timeout / challenge expiry | `expired` with specific reason, `fresh-sign-in`   | Retire generation and dispose entire attempt              |
| Conditional internal forbidden invalidation             | `forbidden`                                       | Dispose attempt; no frontend group-based authorization    |

Duplicate submissions during an active operation return `operation-in-progress` before SDK work starts. `signIn(..., { replace: true })` explicitly replaces a pending operation. A subsequent independent sign-in always starts a fresh lifecycle rather than reusing a challenge/session. Passwords are passed unchanged and are never stored in runtime fields. No application retry loop or periodic/background network renewal exists.

### Generation, operation and revision guards

Every retired/new authentication lifecycle has a fresh private `Symbol` generation. Each asynchronous operation has distinct object identity, captures its generation and (for refresh) its token revision, and owns its timer and bounded result promise. Only the current operation may commit. Every accepted credential replacement increments the private revision and creates an opaque identity authenticated by a private `WeakMap`. Neither JSON nor a fabricated object can recreate it. Generation identity protects against revision reuse across lifecycles. Stale callbacks, timer delivery and cleanup cannot overwrite or dispose a newer attempt/flight, even if the adapter delivered a result before logout but the runtime has not consumed it yet.

**P5-06.5c-F2 — durable protected-data invalidation:** the runtime owns one private symbol,
read through the pure internal `getProtectedDataInvalidationEpoch()`. An **accepted** recoverable
`refresh-unavailable` + `retry-refresh` changes it before settling/publishing that failure, preserving
F1's A-01 guarantees. Observed renewable local access expiry also changes it before publication.
The new symbol is never reused or reset, including after successful recovery, logout or sign-in.
This is neither session generation nor token revision: transient failure preserves the renewable
session/current identity but blocks credential use. Success still replaces the credential revision;
terminal retirement still replaces the generation. No subscription contract, clock, deadline,
safety window, single-flight policy or SDK retry behavior changes.

An earlier subscriber can synchronously initiate recovery and replace the current failure snapshot
with nested `refreshing` before later listeners run. Snapshot-only observation therefore missed a
confirmed retirement boundary. Internal listing consumers now compare the durable epoch in existing
notifications and at point of use; no new lifecycle notification API is needed. The marker contains
no data and never enters React, UI actions, results, URLs or persistence. See the approved narrow
[ADR-009 clarification](../../../docs/decisions.md#p5-065c-f1-clarification-durable-recovery-failure-boundary--2026-11-29)
and historical [F1 evidence](../../../docs/p5-06-5c-f1.md). F2 generalizes that single marker rather
than adding parallel epochs. Its [approved expiry clarification](../../../docs/decisions.md#p5-065c-f2-clarification-renewable-local-expiry--2026-11-29)
and [F2 evidence](../../../docs/p5-06-5c-f2.md) describe A-09.

Renewable expiry is centralized: the expiry timer, credential point-of-use and the shared entry
to a **new** refresh flight establish the same boundary. Acquisition, rejected-credential renewal
and explicit retry therefore cannot bypass actual expiry when timer delivery is delayed. Entry
checks existing flights first: expiry of an already blocked/revoked old handle during valid renewal
does not invalidate that flight. Already blocked failed-renewal state was invalidated by A-01.

Expiry is latched once per current credential identity (generation/revision authenticated), before
observers run. Repeat expired reads and old timer callbacks do not rotate the epoch or republish
expiry, even if wall time later moves backward. Credential replacement clears the latch for the new
identity; the durable epoch is not reset. Safety-window entry at positive remaining lifetime is not
actual expiry. A new accepted credential can establish its own later expiry. Generation retirement
still handles logout, replacement, terminal failure and document retirement. Expiry itself starts no
network activity; already requested on-demand/explicit recovery remains allowed and joins reentrant
recovery once.

**CR-1:** once expiry is observed, clock rollback cannot make the same credential revision usable.
Lease reads, acquisition and asynchronous renewal returns enforce the latch. The
[P5-06 review](../../../docs/p5-06-acceptance.md#qualifications-and-outstanding-verification) records
the historical gap; the [P5-08 fix and verification](../../../docs/p5-08-acceptance.md#cr-1--accepted-for-deterministic-offline-verification-only)
are accepted for deterministic offline verification only. Deployed clock rollback was not verified.
CR-1 is not waived.

### Application deadlines and credential validity

Centralized `AUTH_TIMING` defaults are **30 seconds** for sign-in, **30 seconds** for challenge completion, **60 seconds** for refresh and **180 seconds maximum** for the local challenge lifetime. These are application engineering limits, not AWS configuration values. The challenge deadline is anchored conservatively to sign-in start, consuming elapsed SRP time; it is not knowledge of Cognito's exact server-side expiry. Local validation never resets it. A completion must satisfy both its operation deadline and the original challenge lifetime.

Operation/challenge deadlines use both wall and monotonic clocks; either elapsed bound expires them. Timers settle pending runtime callers without awaiting SDK network completion. Commit paths, subsequent actions and credential reads also enforce deadlines, so suspended/delayed browser timers cannot authorize stale results. Retirement clears timers/handles and synchronously disposes the **entire** attempt/cache; continuing then requires fresh sign-in. Timeout identifies local retirement, not confirmed server rejection, network cancellation or remote revocation.

Access validity is `accessExpiresAt - (Date.now() / 1000 - clockDrift)`, using access metadata, never ID-token expiration. Acquisition above the **60-second** safety window can return a capability without renewal only if the revision has not been latched as expired. Within the window or after latched expiry, acquisition starts/joins one on-demand refresh when the session is renewable. Capability reads recheck session, identity, deadlines, the safety window and the expiry latch. A delayed consumer must reacquire. Synchronous reads never start network activity. A local expiry timer updates usability only; it never refreshes or disposes an otherwise renewable session. Refresh cancels that timer because the adapter revokes its old handle before delivering the replacement. Acquisitions join an existing flight **before** inspecting that revoked handle. A replacement with at most 60 seconds remaining is rejected and retired, not refreshed in a loop.

Refresh policy inspects **both error code and recovery**. Definitive `refresh-rejected`, invalid/revoked handles, malformed outcomes, fresh-sign-in recovery and timeouts retire the attempt. Only completed `refresh-unavailable` + `retry-refresh` with an eligible handle preserves it for a later explicit retry/acquisition. Old credentials stay blocked after that transient failure. This is not a claim that the refresh credential was rejected by Cognito. All joined callers settle consistently; no captured token survives an asynchronous wait. SDK-internal retries remain accepted unchanged.

### Internal P5-06 interface

`getBrowserAuthRuntime()` and `runtime.credentials` are **internal**, not UI capabilities:

- `acquire()` returns a short-lived, non-enumerable, redacted credential capability or safe failure/obsolescence.
- `renewRejected(identity)` forces actual refresh for the current revision, joins its existing flight, or reuses/reacquires a superseding revision within the same generation. An obsolete generation can never refresh a newer session.
- `isCurrent(identity)` checks generation/revision identity only, not validity/authorization; the capability's own `isCurrent()`/`readAccessToken()` additionally enforce usability. Read immediately before use, not into long-lived state.
- `invalidateIfCurrent(identity, "expired" | "forbidden")` retires only the still-current generation **and** revision.
- `subscribeInvalidation(listener)` synchronously lets P5-06 clear protected data/cursors and abort supported requests on lifecycle retirement. References are invalid before observers run; one throwing observer does not prevent other observers or cleanup. Unsubscribe when the consumer is retired.

No raw ID/refresh token leaves the adapter. These capabilities retain no copied access-token string; retirement and refresh invalidate them. Observed expiry keeps that revision unusable even after clock rollback. A token string already copied by a caller **cannot** be physically revoked; memory-only storage does not prevent active XSS or guarantee zeroization.

P5-06 implements response-driven first-401 handling, at most one protected GET replay, conditional second-401 invalidation, backend-derived 403 policy, excluded refresh triggers, request cancellation, protected records and pagination. The [P5-06.2 listing adapter](../api/README.md) consumes these internal capabilities; the [P5-06.3 route-scoped controller/hook](../students/README.md) consumes guarded pages and sanitized lifecycle/recovery state. The admin route is integrated; generic API transport/public registration semantics are unchanged.

### Document lifecycle and logout

Hook unmount, client navigation and ordinary visibility changes preserve the session. `pagehide` invalidates the document runtime; persisted `pageshow` invalidates defensively so BFCache cannot revive retained credentials. Listeners are registered once per runtime, not per hook subscription; unmount never calls `destroy()`. That method is for document/test teardown only. A new document starts unauthenticated; no persistence, cross-tab messages or server session singleton exists.

Logout synchronously retires the generation/operation/flight, clears private references and timers, disposes the attempt, settles pending callers, invokes the protected-data invalidation boundary and publishes unauthenticated state. It performs no remote sign-out or revocation. Browser lifecycle events are **not guaranteed** on every OS/browser termination. jsdom subscription/event tests do not prove real-browser behavior. Operator acceptance confirmed client navigation, reload, tab isolation and local logout. The [P5-08 BFCache record](../../../docs/p5-08-acceptance.md#actual-bfcache) accepts six native Chromium restorations on a local build with synthetic services and data. Firefox, WebKit, deployed restoration and real-device behavior remain unverified.

## Cognito adapter

`createCognitoAttempt()` owns one pool, user, disposable cache, challenge and session. Importing the module does not load the SDK. `signIn()` checks the browser and configuration before a lazy SDK import; disposal while loading prevents object construction. `/login` reaches it only through the public hook and private runtime.

Only the **private runtime** may consume `PrivateAuthSession`. It is a revocable class-backed handle, not a React snapshot, server prop, public DTO or diagnostic object. Enumeration exposes no credentials and JSON serialization is redacted. Read the access token only for the protected API; never log the result. ID/refresh credentials remain in the private SDK session. Renewal/disposal invalidates old handles.

The SDK resolves the canonical username during SRP. The original user and its explicit memory cache are retained for challenge completion and refresh; no user is reconstructed from the entered email. No implicit restoration, `getSession()`, remote logout or application retry loop is used.

## Challenges

The SDK strips `userAttributes.` from callback names and adds it to completion inputs. The adapter accepts only missing `email`, `name`, `given_name`, `family_name` and `phone_number` attributes. Already-valued attributes are excluded. Unknown/reserved/prefixed names, duplicate names and malformed challenge data fail closed. Raw existing values and Cognito session IDs never leave the adapter.

Local input validation sends no request and allows correction of the same challenge. After **any SDK completion failure**, including password-policy rejection, expiry or transport ambiguity, reuse has not been established safely: retire the attempt and start a fresh sign-in. Unsupported callbacks also retire it. Neither password is stored in adapter fields; the SDK may retain operation inputs until its own work completes.

## Refresh and retirement

`refresh()` calls `refreshSession()` even if the cached token is still valid. The SDK preserves an omitted replacement refresh token. A refresh `NotAuthorizedException` is classified as credential rejection; other/unknown errors are recoverable, not proof of invalid credentials. The SDK's accepted internal retries remain enabled. A completed recoverable refresh failure permits a later explicit retry; there is no automatic loop.

Clock drift is **local epoch seconds minus the earlier access/ID issuance time**, per SDK 6.3.22. Positive drift means local time is ahead. Remaining access validity is `accessExpiresAt - (Date.now() / 1000 - clockDrift)`. The public runtime method `getClockDrift()` is narrowly feature-checked because the SDK declarations omit it. Local claim decoding/shape checks do not verify JWT signatures; exact `teachers` membership is only an untrusted UX hint. ID-token expiration is not the API renewal authority.

The adapter rejects overlapping operations; it does not coalesce refreshes. P5-05.3 supplies single-flight orchestration, deadlines, the 60-second safety window, session generations and token revisions; P5-06 owns protected HTTP replay policy. **On a deadline or abandoned in-flight operation, synchronously dispose the entire attempt. Never reuse its SDK user or storage.** Late SDK writes happen before callbacks; an ignored callback alone is insufficient. Disposed storage ignores writes, old handles are revoked, and pending operations resolve with a sanitized disposed outcome. Continuing authentication then requires a new isolated attempt. Runtime generation/revision checks must still reject obsolete results already delivered before disposal.

Disposal is local: it does not cancel unsupported SDK transports, revoke JWTs, undo remote side effects or guarantee physical JavaScript memory zeroization.

## Device tracking

ADR-009 requires the deployed pool to retain **Don't remember**, with a P5-09 release verification gate. Application code calls no device APIs and persists no device metadata. The SDK can nevertheless issue device authentication/confirmation requests before callbacks if Cognito supplies device challenges/metadata. The dated ADR accepts that limitation; the adapter does not intercept production transport or override SDK methods. An exposed device-confirmation callback fails safely, but already-issued SDK requests cannot be undone.

Offline tests separate mock-only adapter behavior, real SDK/transport behavior and explicitly named device diagnostics. None establishes live Cognito or production-browser compatibility.

Runtime verification also separates controlled adapter/clock race tests, lazy-facade/server tests, React SSR/hydration/Strict Mode tests and `auth-runtime.sdk.test.ts`. The latter runs the installed SDK's real SRP/challenge/refresh methods against explicit synthetic transport fixtures, including delayed refresh cache writes after timeout/logout while a new session stays current. All authentication suites block unmatched live requests and persistent-storage access. Existing adapter and device-diagnostic suites remain intact.

## Teacher login UI (P5-05.4)

`src/app/login/page.tsx` is a static server page with metadata, branding and Next.js playground links. `LoginFlow` initially renders a neutral, credential-free shell on the server and during hydration. **No form or credential input exists before React attaches handlers.** Without JavaScript the page explains that sign-in needs JavaScript; navigation remains available. Only after hydration does `isCognitoConfigured()` check public Cognito syntax, without SDK/network probing or dependency on API configuration. Missing/malformed configuration renders a generic unavailable state.

The UI imports only `useAuth()` and public snapshot/action/input types, never the SDK, private store or credential acquisition APIs. It selects screens from the current snapshot, not from action completions. There is no redirect, teacher-hint authorization, protected request or new challenge deadline. Signed-in confirmation is neutral; logout remains immediate, including during pending authentication/renewal. Only eligible `retry-refresh` states offer explicit renewal. Ordinary sign-in never uses `replace: true`.

Uncontrolled inputs keep transient form values out of React state. Email is trimmed on submission; passwords are not trimmed or normalized, support paste/password managers and have no invented complexity policy. Submitted passwords/confirmation are immediately cleared. Challenge attributes use only the sanitized missing descriptors and original normalized names. Per-form synchronous guards prevent duplicate submissions; operation identities/mount guards prevent obsolete promise failures from reopening UI or restoring input values.

Form cleanup clears DOM values on unmount, challenge retirement/cancellation and full-document lifecycle events. UI `pagehide`/persisted `pageshow` handlers only clear transient inputs; session ownership stays in the runtime. Login links use Next.js `onNavigate` to request one application confirmation for a dirty **client-side** departure. Full-document links, reload and document Back/Forward use only the browser's `beforeunload` warning; modified/new-tab/download clicks do not warn or clear the original form. Cancelling retains values; acceptance clears them through the existing unmount/page lifecycle cleanup. There is no confirmation-suppression flag. Same-document history navigation has no supported cancellable Next.js hook here: it clears the departing form on unmount without a prompt. The native listener stays attached only while a sensitive form is mounted and checks uncontrolled values at event time, including silent autofill; input/change-only listener toggling would miss some autofill. Some browsers may treat that listener as a BFCache limitation. Ordinary visibility changes preserve input. Established sessions survive client navigation/unmount. Browser-native password-manager behavior, physical memory zeroization and universal lifecycle-event delivery are not controlled by the application.

`tests/e2e/auth.spec.ts` runs the real runtime and installed SDK with exact FIFO Cognito transport fixtures. Shared synthetic SRP/JWT/challenge fixtures live in `src/test/cognito-fixtures.ts`; no custom application cryptography was introduced. The unchanged automatic browser network guard still blocks unmatched external/API traffic. The test web server explicitly overrides Cognito identifiers with synthetic values, never reuses a developer server, and preloads `tests/e2e/server-network-guard.mjs`. The server guard checks URL/string/Request/options hosts, including Node hostname overrides, and disables fetch redirect following before transport; it is an AWS denylist for the tested SDK/Next transports, **not a universal egress firewall**. References captured before preloading, custom dispatchers/raw sockets and arbitrary subprocess environments are outside its guarantee. Next's actual Node-options parsing and child-process inheritance are regression-tested with mocked transports.

The browser storage audit retains the known-key/synthetic-credential guard and adds key-independent write probes. Capture a full persistent-state baseline after framework hydration and before authentication; compare localStorage/sessionStorage value digests, all context cookies (including HttpOnly), IndexedDB databases/stores/records and Cache Storage entries afterward. Mutation probes also detect write-then-delete behavior under neutral names. Baselines retain unrelated pre-existing framework preferences; unexpected enumeration errors fail instead of being silently treated as empty. Unsupported APIs are explicit in the snapshot. Assertions cover challenge, success, failure, logout, obsolete responses, reload and tab isolation; `afterEach` checks occur before context teardown, not during or after it. This does not claim to audit every browser/OS persistence mechanism.

**P5-06 prerequisite (F-02) implemented in P5-06.1b:** the browser guard distinguishes coherent exact `/admin/students` document/RSC envelopes from protected API traffic without blanket-whitelisting `/admin`. Admin-route integration and audit hardening followed; A-07's browser redirect limitation remains scoped to the tested scenario. The committed classifier and both network guards were unchanged in P5-06.2.

`playwright.production.config.ts` requires explicit isolated configured/no-env build directories via `STRUCTLAB_TEST_BUILD_DIR` and `STRUCTLAB_NOENV_BUILD_DIR`. Both copies must exclude all `.env*` files; the configured copy is built with synthetic integration variables, the no-env copy with all four integration variables removed. Production smoke verifies safe HTML/RSC, lazy browser SDK loading, sign-in/logout, mobile layout and unavailable configuration. No production smoke should use a developer-configured build. The P5-08.4b targeted Firefox/WebKit production smoke uses the opt-in `playwright.production.compatibility.config.ts`. See the [P5-08 record](../../../docs/p5-08-acceptance.md) for scoped browser acceptance and the [P5-09 record](../../../docs/p5-09-acceptance.md) for deployed verification limits.

`pnpm exec playwright test -c playwright.bfcache.config.ts` uses the isolated local production build from `STRUCTLAB_TEST_BUILD_DIR` with synthetic services and data. It runs the full Chromium binary, removes **only** the default `--disable-back-forward-cache` switch, and retains routing, service-worker blocking and the server preload. It records document identity, browser-generated page events and `notRestoredReasons`. Security assertions run even if the browser reloads; a restoration pass requires the original document identity and browser-generated `pageshow.persisted === true`. Without both, the case is marked skipped/**NOT VERIFIED**. No Firefox/WebKit installation is required or authorized by this diagnostic.
