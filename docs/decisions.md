# Architecture Decisions

Short decision records for choices that affect the project structure.

## ADR-001: Single-page interactive canvas

**Status:** Accepted

The first release uses one route (`/`) with all five structures available through header tabs.

**Why**

- The playground should be immediately usable on landing.
- Structure switching should be fast.
- Direct links still work through `?structure=`.
- Future standalone pages can reuse the same structure modules.

## ADR-002: Persistent mounted panels

**Status:** Accepted

All five structure views are mounted once. Inactive panels are absolutely positioned, transparent, `inert`, and `aria-hidden`.

**Why**

- Preserves each structure's state when switching tabs.
- Avoids a global store or session cache.
- Keeps each structure engine local and independently reusable.

**Trade-offs**

- Inactive panels must pause playback.
- Layout IDs must be namespaced per structure.
- The shell must avoid rendering hidden focusable content.

## ADR-003: URL synchronization without navigation

**Status:** Accepted

The active structure is stored in `?structure=` and updated with `window.history.replaceState`.

**Why**

- Direct links work.
- Browser back/forward works through Next's router integration.
- No server round-trip or full page reload.
- Operation history is not serialized into the URL.

## ADR-004: Trace-based state instead of direct mutation

**Status:** Accepted

Every operation produces immutable frames containing a state snapshot, operation metadata, complexity, and visual highlights.

**Why**

- One model powers stepping, playback, logs, and animations.
- Intermediate operations such as array shifts and pointer rewiring can be inspected.
- Engines remain deterministic and testable.

**Trade-offs**

- Trace history must be bounded.
- New operations branch from the current frame and discard future frames.

## ADR-005: No global state library

**Status:** Accepted

Structure state remains inside each structure engine.

**Why**

- Each structure is independent.
- The shell only needs the active structure ID.
- Future pages can import a structure without wiring a global store.

**Trade-offs**

- Cross-structure features would require an explicit shared abstraction later.

## ADR-006: Queue and deque complexity

**Status:** Accepted

Queue and deque operations are presented as O(1) end operations. Visual recentering after removal is presentational only.

**Why**

- These are abstract FIFO/deque structures, not naive array-shift implementations.
- The visual rail should stay compact and readable.

**Trade-offs**

- The UI must not imply that visual compaction is part of the data operation.

## ADR-007: Dark-first visual system

**Status:** Accepted

The first release is dark-mode only.

**Why**

- The target aesthetic is Linear/Raycast-inspired.
- It reduces visual and accessibility scope for v1.
- A light theme can be added later through CSS variables.

## ADR-008: Shared context through the repository

**Status:** Accepted

Team context lives in versioned project documentation rather than a shared chat session.

**Why**

- Both developers can use separate OpenCode sessions and clones.
- Decisions are reviewable in Git history.
- New contributors get the same context.
- Avoids sharing shell and filesystem access through an OpenCode server.

**Files**

- `AGENTS.md` — agent instructions
- `docs/architecture.md` — system design
- `docs/conventions.md` — branch, commit, and PR rules
- `docs/decisions.md` — this file

## ADR-009: Browser-only Cognito SRP authentication with ephemeral session state

**Status:** Accepted — 2026-11-27

**Implementation status:** Pending P5-05 and P5-06

This is the original 2026-11-27 decision-stage status; the current P5-06
implementation/manual-acceptance status is recorded in the [P5-06.7 closeout](#p5-067-acceptance-clarification--2026-11-29).

**Context**

P5-04 audited authentication against frontend commit `b30050b3113e379729297e55e31a4de530110b8c` and backend commit `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`. The operator manually approved all seven decisions below in P5-04.3. Explicit acceptance of the SDK lifecycle and SDK-internal retries resolves the audit's design-level BLOCKED verdict; implementation acceptance remains pending. No SDK installation, integration, or production-build compatibility is implied.

The pinned backend documentation describes email-based sign-in, a public App Client without a client secret, SRP and refresh authentication enabled, and self-sign-up disabled. Access tokens last 15 minutes, ID tokens 60 minutes, and refresh tokens 7 days. Refresh-token rotation is disabled; token revocation is enabled. The exact, case-sensitive teacher group is `teachers`. These documented settings were not independently reverified against AWS during P5-04.

**Approved decision**

1. **SDK:** Use exactly `amazon-cognito-identity-js@6.3.22`, without a caret or tilde, when installing during P5-05. Isolate all SDK-specific behavior behind a dedicated Cognito adapter. This is a time-boxed v1 bridge: maintenance started on 2026-09-01, with critical bug fixes and security patches supported during maintenance; support ends on 2027-03-01. If operation continues after submission, migration to a supported authentication solution must finish before end of support. Proposed completion target: 2027-02-15. Migration ownership must be established separately; no owner is assigned here.
2. **Retries:** No automatic application-level login retries, no automatic `POST /students` retries, and no additional application retry loop around Cognito operations. SDK-internal retries within the audited behavior of this exact version are accepted. Refresh and revocation transport can make up to six attempts under the audited retry bounds; some non-transient errors may also be retried. Supported cancellation and retry-limit controls are not available for all SDK authentication operations. Require bounded application waiting and stale-operation invalidation; invalidation does not cancel the underlying SDK network request. Preserve the generic API client's one-request/no-retry behavior. Authentication refresh is single-flight, with at most one protected GET replay after an observable `401`, as specified below.
3. **Storage:** Use direct browser-to-Cognito SRP and a private browser-only module-level runtime, subscribed to through `useSyncExternalStore`. React receives only sanitized authentication snapshots. All session, SDK, challenge, and protected-data storage is ephemeral and isolated per tab and authentication attempt.
4. **Logout:** v1 provides immediate local logout, including when Cognito is unreachable. Remote current-session revocation and global sign-out are outside v1 scope. Local logout does not revoke an issued JWT: an access token may remain usable until its documented 15-minute expiration.
5. **Minimatch:** Temporarily accept the existing moderate `minimatch@10.2.6` advisory, `GHSA-g3hv-75wg-m249 / CVE-2026-118764`, until P5-07. P5-04 demonstrated no application-runtime exploit path, but this is a real dependency and tooling/CI risk, not a false positive. Re-audit after SDK installation in P5-05; reassess and address it in P5-07. Do not introduce an unverified major-version override. P5-04.3 authorizes no dependency changes.
6. **AWS and CORS:** Use the existing manually deployed backend and Cognito configuration. Current documented API CORS permits `http://localhost:3000`. Verify relevant localhost error behavior in P5-08; production HTTPS origin configuration and gateway-generated error-response CORS verification remain pending for P5-09. Any AWS configuration modification requires separate explicit operator approval. No proxy workaround, BFF, additional AWS resources, or upgrade to a paid AWS account plan is authorized.
7. **Architecture:** Plan `/login` and `/admin/students`, while preserving the public playground and registration routes. The backend alone authorizes access. Send only access tokens to `GET /admin/students`, never ID or refresh tokens to the StructLab API. Treat `teachers` membership only as an untrusted UX hint. A dedicated authenticated listing adapter handles session acquisition, forced refresh, and bounded GET replay without changing generic API retry semantics. Do not add a global state-management library, BFF, authentication proxy, custom SRP cryptography, sixth structure tab, or playground rewrite.

**Why**

The selected SDK supplies the required SRP and new-password flows and permits explicit per-instance storage. Its smaller integration scope supports the submission deadline without infrastructure changes. The operator accepts its short remaining support window and internal retries in exchange for a strictly isolated memory-only lifecycle. These are project-specific, time-limited trade-offs, not a long-term SDK endorsement.

**Session and authorization architecture**

- Initialize the runtime and SDK only in the browser. Provide a deterministic unauthenticated server snapshot and referentially stable client snapshots. Protected routes render a neutral server shell with a client-side session gate; protected records must not enter server HTML or RSC payloads.
- Keep access/ID/refresh tokens, canonical username, SDK metadata and references, challenge state, student records, and cursors private and in memory. Never put token values in public React snapshots, server props, server HTML, RSC payloads, URLs, logs, or telemetry. Do not use localStorage, sessionStorage, persistent cookies, IndexedDB, or persistent token/protected-data caches. Do not share sessions across tabs.
- Client navigation preserves the session; hard reload clears it. Full-document departure and BFCache restoration must not restore obsolete authentication or protected data. Separate tabs have independent sessions. Public routes must remain usable without initializing authentication.
- Supply explicit disposable memory storage to both `CognitoUserPool` and each manually constructed `CognitoUser`. Each attempt owns isolated SDK instances and storage; preserve the SDK's canonical username privately. Disposed storage is cleared, rejects or ignores late writes, and is never reused. Ignoring stale callbacks alone is insufficient because the SDK can write its cache before invoking the callback.
- Guard operations with session generations, operation identity, and token revisions. Invalidation or application timeout retires the operation; obsolete callbacks and internal storage writes cannot publish credentials or restore a session. Late completion must not clear or overwrite a newer attempt.
- Represent unauthenticated, signing-in, `NEW_PASSWORD_REQUIRED`, authenticated, refreshing, forbidden, recoverable authentication failure, expired, and immediate-local-logout transitions. For `NEW_PASSWORD_REQUIRED`, collect missing required attributes without modifying already-valued required attributes. Unsupported MFA, password-reset-required, and unexpected challenges exposed through application callbacks fail safely without application-initiated speculative authentication calls. SDK-managed device requests are subject to the dated device-tracking clarification below. Use generic errors that expose neither account existence nor raw SDK messages or sensitive attributes.
- Logout immediately invalidates the generation; clears access, ID, and refresh tokens; disposes SDK storage; clears challenges and SDK references, student records, and pagination; and aborts pending protected API requests where supported. Stale sign-in, refresh, and listing completions cannot restore authentication or protected data. SDK work that cannot be cancelled remains isolated until completion.
- Public `POST /students` remains independent of Cognito, sends `{ fullName, group }`, and contains no Authorization header. Public health calls also remain unauthenticated. Existing registration and playground behavior must not change.

**Refresh and authorization policy**

- Base renewal on access-token expiration, accounting for clock drift and a proposed 60-second safety window. Prefer on-demand renewal over periodic background refresh.
- Force renewal with `refreshSession(refreshToken, callback)`; `getSession()` may return cached credentials and does not establish forced renewal. Maintain one refresh flight for the current generation, recording operation identity and token revision. Commit only a still-current result.
- A protected GET records its generation and token revision. An observable first `401` triggers actual forced refresh, joins the appropriate in-flight refresh, or reuses an already renewed token when the rejected revision has been superseded. Replay that GET at most once. Never form a refresh/replay loop.
- A second `401` invalidates the session only if its generation and token revision remain current. Definitive refresh-token invalidation requires reauthentication. Transient refresh failure produces a recoverable outcome without uncontrolled retries beyond the accepted SDK behavior.
- `403`, network/CORS failures, timeout, abort, `429`, and `5xx` never trigger response-driven authentication refresh. A CORS-hidden HTTP error is a transport failure, not an observable `401`.
- The documented listing outcomes are: missing/invalid token `401`, teacher access token `200`, teacher ID token `401`, and non-teacher access token `403`. A forbidden result clears protected data and does not refresh. Group hints never replace this backend decision.
- Keep protected records and pagination session-scoped. Preserve opaque cursors, handle empty pages with a next cursor, and do not assume stable scan ordering or automatically fetch all records. Obsolete listing responses cannot repopulate cleared state.

**Alternatives considered**

- **AWS Amplify Auth v6:** Actively supported with configurable token storage, but audited Auth 6.21.2 uses a separate global `signInStore` backed by sessionStorage. Custom token storage does not isolate challenge persistence; per-context token providers do not isolate that global store. It fails this project's strict memory-only lifecycle requirements. No unsupported SDK monkey-patching or persistence fallback is accepted.
- **AWS SDK v3 plus SRP:** Does not supply the complete high-level SRP flow on its own. No approved external SRP component was selected, and custom cryptography is outside scope.
- **Cognito Managed Login with code/PKCE:** The existing callback does not target StructLab. Redirect and persistence behavior require a different session design, and AWS configuration changes are not approved.

These alternatives are rejected for the current project requirements, not as universally insecure or unsuitable solutions.

**Trade-offs and accepted risks**

- Memory-only storage reduces persistence-related exposure but does not prevent active XSS or guarantee physical memory zeroization. Minimize secret reachability, avoid sensitive logging, and verify real SDK storage behavior.
- Reload intentionally ends the local session; server-side code cannot determine the private browser session. Client navigation must preserve it without exposing credentials through React state.
- Immediate local logout remains available offline, but does not provide remote revocation or terminate other devices. Issued access tokens retain their remaining validity.
- The accepted SDK lifecycle requires the migration checkpoint above. Internal retry/cancellation limitations require bounded waiting, disposable storage, and race tests, not claims of network cancellation.
- Minimatch acceptance ends at the P5-07 reassessment checkpoint. Deployment remains limited by documented CORS until separately approved P5-09 configuration; no frontend workaround is authorized.

**Required implementation acceptance conditions**

All items remain pending; design approval is not evidence of implementation verification:

- Install the exact SDK and audit the resulting lockfile in P5-05. Confirm actual engine constraints and verify frontend Node 24 compatibility under [ADR-010](#adr-010-frontend-nodejs-24-runtime-standardization), which supersedes the Node 22 verification target only. Historical context: P5-04 reported a requirement of Node.js 22.22.2 or newer within the previous Node 22 target. Node 22 verification was not performed. Verify actual browser, Next.js, and React compatibility; the other authentication acceptance conditions remain separate.
- Test actual selected-SDK memory-only behavior, per-attempt storage isolation, session generations, token revisions, late writes, and race conditions. Test login and `NEW_PASSWORD_REQUIRED`, required attributes, unsupported challenges, and sanitized failures.
- Test single-flight refresh, true forced renewal, delayed `401`s, one-GET replay, excluded refresh triggers, terminal/transient refresh failures, logout, and stale protected requests.
- Test SSR, hydration, client navigation, reload, tab isolation, full-document departure, and BFCache restoration. Run public registration and playground regression tests, a no-env production build, and production bundle-impact measurement.
- Add mocked Cognito transport tests. The browser network guard must distinguish application navigation to `/admin/students` from protected API traffic. Automated tests must block every unmatched Cognito and deployed AWS request, not allow live fallback.
- Perform live authentication verification only under separate approval, with synthetic-only accounts/data. Do not create, reset, disable, or modify any Cognito user for `NEW_PASSWORD_REQUIRED` testing without separate explicit operator approval.
- Verify localhost error behavior in P5-08. Complete gateway-generated error-response CORS verification and separately approved production HTTPS origin configuration in P5-09. P5-09 deployment acceptance also requires verification that the actual deployed User Pool has device tracking disabled, as specified below; enabled or unverifiable tracking blocks acceptance pending resolution through separate operator approval. No AWS configuration change is authorized by this ADR alone.

Historical baseline only, not new P5-04.3 verification: Vitest 522/522 PASS; Playwright 30/30 PASS; lint, typecheck, formatting, production build, and no-env production build PASS.

**Deferred work and sources**

P5-05/P5-06 implement and verify this design; P5-07 revisits minimatch; P5-08/P5-09 handle the verification and deployment gates above. Remote revocation/global sign-out remain outside v1. Establish migration ownership separately and, if the project continues after submission, complete migration before 2027-03-01, targeting 2027-02-15.

- [Official SDK lifecycle announcement](https://github.com/aws-amplify/amplify-js/issues/14580), checked during P5-04 as of 2026-11-27.
- [Exact SDK registry metadata](https://registry.npmjs.org/amazon-cognito-identity-js/6.3.22); audited SDK source commit `aed736250bf9ae963c6a21ef64c1f2f11ed49dbc` in [aws-amplify/amplify-js](https://github.com/aws-amplify/amplify-js/tree/aed736250bf9ae963c6a21ef64c1f2f11ed49dbc/packages/cognito-identity-js).
- [Audited Amplify challenge store](https://github.com/aws-amplify/amplify-js/blob/a50674c2470c18020cd8b5f9154a86790b4d4721/packages/auth/src/client/utils/store/signInStore.ts).
- [Minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249).
- [AWS challenge completion requirements](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_RespondToAuthChallenge.html) and [token revocation semantics](https://docs.aws.amazon.com/cognito/latest/developerguide/token-revocation.html).
- Pinned backend [README](https://github.com/akio-q/struct-lab-backend/blob/ede047e8d2a2f188e5057e62ac0620dfb29c34b9/README.md), [frontend integration contract](https://github.com/akio-q/struct-lab-backend/blob/ede047e8d2a2f188e5057e62ac0620dfb29c34b9/docs/frontend-integration.md), and [manual deployment](https://github.com/akio-q/struct-lab-backend/blob/ede047e8d2a2f188e5057e62ac0620dfb29c34b9/docs/manual-deployment.md), especially lines 193–250, 431–441, 548–571, 628–643, and 710–724. Deployed settings must be distinguished from CDK reference defaults.

### P5-05.2b clarification: Device tracking — 2026-11-27

**Approval and implementation status**

The operator explicitly approved all five clarifications below on 2026-11-27. They supplement ADR-009, which remains Accepted, without replacing or reopening its original seven decisions. P5-05.1 is complete, committed, and pushed. P5-05.2 stopped before adapter implementation; P5-05.2a completed manual device-tracking verification. This clarification resolves that device-policy blocker at the architecture-decision level only. The Cognito adapter remains pending; browser compatibility is not verified; runtime lifecycle and race-condition acceptance remain pending. P5-05.2b does not implement authentication or authorize AWS configuration changes.

**Approved clarifications**

1. **Device tracking remains disabled:** StructLab v1 requires the deployed Cognito User Pool to retain **Don't remember** device tracking. Remembered-device functionality is outside v1 scope. The absence of device-related SDK operations during ordinary authentication depends on this deployment configuration, not an unconditional adapter guarantee.
2. **No application-initiated device operations:** Application code must not explicitly initiate device authentication, device registration or confirmation, device remembering, or device-status modification. Do not add device-management UI or another device-related authentication flow. Do not persist device credentials or metadata; all existing strict memory-only and per-attempt disposable-storage requirements continue to apply.
3. **Accepted SDK limitation:** The selected SDK can automatically initiate device requests before application callbacks when Cognito returns the corresponding challenge or metadata. No supported SDK API capable of intercepting or disabling those internal paths was identified. This limitation is explicitly accepted for v1 under the manually verified disabled-device-tracking configuration. It is not permission to enable tracking or deliberately initiate device operations. The adapter must not claim unconditional prevention of SDK-managed device requests. Do not use unsupported SDK monkey-patching, private-method overrides, global production transport interception, or custom SRP cryptography. Unsupported challenges exposed through application callbacks must still fail safely. Disposing memory storage or rejecting callbacks cannot undo requests already issued or guarantee prevention of remote device-related side effects.
4. **P5-09 deployment gate:** Before release, verify that the **actual deployed User Pool has device tracking disabled**. CDK reference defaults or source code alone are not evidence of deployed state. If tracking is enabled or its state cannot be verified, deployment acceptance remains blocked until the discrepancy is resolved through separate operator approval. The earlier manual observation does not remove this release gate.
5. **Future security review:** Any proposal to enable device tracking requires separate explicit operator approval, a new authentication/security review, and reassessment of SDK-managed device operations and session/device-credential isolation. This clarification grants no approval for future AWS configuration changes.

**Historical SDK diagnostic evidence — P5-05.2**

The actual installed `amazon-cognito-identity-js@6.3.22` implementation was exercised with synthetic fixtures and mocked transport. Two of two scenarios reproduced device requests before any application callback:

- `USER_SRP_AUTH` → `PASSWORD_VERIFIER` → `DEVICE_SRP_AUTH` (an additional `RespondToAuthChallenge`).
- `USER_SRP_AUTH` → `PASSWORD_VERIFIER` → `ConfirmDevice` (after `NewDeviceMetadata`, before `onSuccess`).

Both reported zero callbacks before the device request, zero unmatched network requests, and zero persistent-storage accesses. Real networking was blocked; SDK authentication methods were not mocked. These are historical P5-05.2 diagnostic results, not tests rerun in P5-05.2b, adapter acceptance, or proof of browser compatibility.

Installed-package evidence, relative to `node_modules/amazon-cognito-identity-js/`: `src/CognitoUser.js:499–502` dispatches device authentication; `650–676` sends the device response; `511–562` confirms a new device before `onSuccess`. No supported interception/disabling control was identified in `index.d.ts:52–76,426–445` or `src/CognitoUserPool.js:28–60`.

**Manual deployment evidence — P5-05.2a, 2026-11-27**

The operator reported inspecting AWS Management Console, supplying a Console screenshot and explicitly confirming the inspected pool identity: region `eu-north-1`, User Pool `eu-north-1_5v0nXILuU`. Observed settings were:

- Device tracking / Remember user devices: **Don't remember**.
- MFA enforcement: **No MFA**.
- Session tracking: **Disabled**.
- Passwordless status: **Inactive**.
- Available authentication choice: **Password**.

This records operator-provided manual evidence, not independent AWS CLI verification or a fresh API inspection by the agent. No AWS configuration was modified. The observation is dated and specific to that pool; it does not establish that configuration cannot drift or that SDK-managed device requests are universally prevented.

### P5-06.5c-F1 clarification: Durable recovery-failure boundary — 2026-11-29

**Status:** Operator-approved narrow internal clarification of ADR-009, not a replacement decision.

The A-01 diagnostic confirmed that a runtime subscriber can synchronously start explicit recovery
while processing recoverable failure. Nested `refreshing` then hides the failure from later listing
subscribers. Depending on registration order, old GETs could replay and retained rows/cursors resume.
No shipped synchronous UI trigger, backend authorization bypass, cross-account disclosure or live
AWS impact was established.

The existing runtime owns an opaque Recovery Failure Epoch with a pure internal getter. Replace it
only at an accepted recoverable-refresh failure, before settlement/publication/observers. Never
restore an earlier value, including after recovery or session replacement. It is independent of
generation, token revision and consumer operation/lifecycle identities, contains no credentials or
records, and never enters React snapshots, UI results, URLs or persistence.

Authenticated listing operations capture it before acquisition and recheck it throughout acquisition,
dispatch/body completion, renewal/replay and private guarded publication. Controller route ownership
observes changes before snapshot equality, records the boundary processed before reentrancy, clears
operations/pages/cursor/progress/errors/retries and commits safe state before aborting old work.
Old work remains retired after recovery. External recovery does not auto-list; controller-owned
explicit recovery retains its first-page restart. Transient failure does **not** retire the renewable
session. Existing subscriptions, single-flight, deadlines, safety window, terminal retirement and
SDK-internal retries remain unchanged.

The original six interleavings are permanent synthetic regressions; these are not actual-SDK/live
evidence. See [F1 evidence](p5-06-5c-f1.md). The separately confirmed renewable-local-expiry ordering
issue is outside this marker's approved scope and requires separate authorization. Remaining audit
hardening and all live/release gates remain open. The historical P5-05 acceptance record is unchanged.

### P5-06.5c-F2 clarification: Renewable local expiry — 2026-11-29

**Status:** Operator-approved narrow generalization of F1's nonterminal invalidation mechanism.
The original ADR-009 and dated F1 evidence remain historical records, not rewritten acceptance.

A-09 confirmed that synchronous recovery from renewable `expired` can obscure that snapshot for
later listing listeners, restoring previously accepted rows/cursor depending on subscriber order.
No shipped synchronous UI trigger, backend bypass, cross-account disclosure or live AWS impact
was established. Generalize the existing single marker to **ProtectedDataInvalidationEpoch** with
pure internal `getProtectedDataInvalidationEpoch()`; do not retain a parallel failure-only marker.

Both accepted recoverable-refresh failure and observed renewable access expiry replace the opaque
symbol before observers. Expiry is established centrally once per current credential identity,
before publication, from timer, credential use or entry to a new refresh flight. Repeated observation
of that identity does not rotate/re-publish expiry. The latch resets on credential replacement or
generation retirement; the durable epoch never resets. Positive remaining lifetime inside the
60-second safety window is not expiry. Join an existing valid flight before inspecting its old
possibly revoked handle; crossing old-token expiration during that flight is not another boundary.
Previously blocked failed-renewal state already has its failure invalidation boundary.

New-flight entry detects actual expiry even with delayed timers and rechecks generation/flight
after reentrant expiry observers. Requested on-demand/explicit recovery can still proceed or join
one nested flight; logout/replacement instead makes the outer request obsolete. A listing captured
before the boundary, including its detecting operation, must retire without adopting a new epoch.
A legitimate new operation after the boundary may acquire/join recovery. Controller-owned explicit
recovery after processed expiry still restarts page one; external recovery stays idle. No new
automatic GET/reacquisition/renewal loop, second renewal action or fresh-sign-in policy is introduced.

F1's adapter, private-ticket and controller cleanup obligations now apply to both events. Generation,
revision, controller lifecycle and operation identities remain distinct. SDK, clocks/drift, deadlines,
safety window, generic transport, UI/public hooks, subscriptions and all release gates stay unchanged.
See [F2 evidence](p5-06-5c-f2.md); this does not complete P5-06 or other audit hardening.

## ADR-010: Frontend Node.js 24 runtime standardization

**Status:** Accepted — 2026-11-28, with explicit operator approval

**Context**

The previous frontend target was Node.js 22.x, while local development and successful verification used Node 24.18.0. The teacher imposes no specific Node.js version. Historical P5-05.5a evidence under Node 24.18.0 and pnpm 11.14.0: Vitest 795/795 (54 files), Playwright 53/53, production browser smoke 3/3, normal/no-env/synthetic-config production builds, lint, typecheck and formatting all passed. These are prior-checkpoint observations, not evidence of an executed Node 24 CI workflow or a deployed Vercel runtime.

**Decision**

- Standardize the frontend on **Node.js 24.x** for local development, CI and future Vercel deployments. Set `package.json` `engines.node` to `24.x` and CI `node-version` to `24`. Keep pnpm pinned to **11.14.0**; do not change dependency versions. Node 24.18.0 is the currently verified local version, not an exact deployment patch pin.
- Vercel supports Node.js 24.x. Future frontend project settings must target that major; no Vercel settings change, deployment trigger or actual deployment runtime verification is authorized or claimed here. That verification remains P5-09 work.
- The separate backend AWS Lambda runtime remains **`nodejs22.x`**, with no backend code, infrastructure or deployment changes. Frontend and backend do not need identical Node majors.
- **Node 22: NOT VERIFIED — SUPERSEDED as the frontend acceptance target by operator-approved Node 24 standardization.** Lack of testing is not evidence of incompatibility. This supersedes only ADR-009's frontend Node 22 verification checkpoint, not its seven original decisions, device-tracking clarification or remaining authentication acceptance conditions. Actual BFCache and separately approved live Cognito verification remain pending.

**Consequences**

One supported frontend major reduces environment divergence between development, CI and deployment. Minor/patch releases must satisfy the locked dependencies' engine constraints; the historical Node 22 dependency constraints remain valid package metadata. Future Node major-version changes require deliberate review and synchronized configuration/documentation rather than following a provider's default automatically.

Source: [Vercel supported Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), checked 2026-11-28; the provider lists 24.x and manages minor/patch updates within the selected major.

## P5-05.6 acceptance clarification — 2026-11-28

**P5-05 — COMPLETE WITH APPROVED VERIFICATION DEFERRALS.** The authoritative [acceptance record](p5-05-acceptance.md) records completed implementation, prior implementation-agent tests, the independent P5-05.5c PASS WITH LIMITATIONS source review (no independently executed suites), operator live Cognito sign-in acceptance and the P5-06 handoff.

ADR-009's original seven decisions, its device-tracking clarification and ADR-010 above are preserved. Their dated pending statements describe those historical checkpoints, not the current closeout. ADR-009's full P5-05/P5-06 implementation scope remains incomplete: protected listing, HTTP integration, bounded 401 replay and backend authorization verification are P5-06 work.

On 2026-11-28 the operator explicitly approved actual BFCache deferral to P5-08, live token-refresh deferral to P5-06 and live `NEW_PASSWORD_REQUIRED` deferral to P5-08. All three remain **NOT VERIFIED**; actual BFCache is a mandatory unresolved production-release gate, not waived. Account changes for challenge testing require separate explicit approval. Proceeding to P5-06 is permitted; production release is not authorized. Remaining browser/CORS, deployed device-tracking, updated GitHub Actions and Vercel Node 24 verification retain their pending statuses in the acceptance record. No infrastructure or account changes are authorized by this clarification.

## P5-06.7 acceptance clarification — 2026-11-29

**Status:** P5-06 implementation complete with qualified manual acceptance; P5-07 is next.
The [P5-06 acceptance record](p5-06-acceptance.md) is authoritative for the
operator's observed live listing, natural expiry and manual renewal, partial
pagination and offline-recovery evidence limitations. This updates the dated
P5-05.6 statement that live renewal was not yet verified; it does not rewrite
the historical P5-05 record, prove network-level renewal details, authorize
production release or waive any other ADR-009/ADR-010 condition.

The P5-06.5d independent read-only review found **CR-1**: once local credential
expiry is observed, moving the wall clock backward can make the same internal
credential appear usable again. The shipped UI still requires explicit renewal;
the backend's token-expiry check remains authoritative. No backend authorization
issue was established. The operator explicitly approves deferring correction
and deterministic offline verification of CR-1 to **P5-08 as a mandatory
production release gate**, not as a permanent waiver. This is a dated
acceptance disposition, not a change to runtime semantics or the P5-06.5c-F2
clarification. **A-05 remains APPROVED DEFERRAL — P5-08**: manual retry is
unchanged, with no claimed Retry-After/backoff compliance. Actual BFCache and
live `NEW_PASSWORD_REQUIRED` remain NOT VERIFIED and mandatory under their
existing approvals; account modifications require separate authorization.
P5-07 minimatch/reduced-motion, P5-08/P5-09 CORS, P5-09 deployed Vercel Node 24
and device tracking, updated Node 24 CI execution, and SDK migration ownership
remain open. No AWS, backend or deployment decision changes here.

## P5-07.6 acceptance clarification — 2026-11-29

**Status:** P5-07 complete with operator-reported manual playground acceptance; [P5-07 acceptance](p5-07-acceptance.md) is authoritative for this checkpoint. This dated clarification does not rewrite prior P5-05/P5-06 decisions or evidence.

The temporary minimatch advisory acceptance in ADR-009 ended with a lockfile-only compatible-parent remediation: minimatch 10.2.6 is absent; 11.0.9 and unaffected 3.1.5 remain. No unverified major override was used. Broader parent-supported transitive updates were accepted, including shadcn 4.23.1 and ts-morph 28.0.0. The three pre-existing ESLint-plugin peer-range exclusions are **not** resolved; the peer check exits 1.

The existing array `AnimatePresence initial={false}` boundary now encompasses slots and items, preventing the documented first-render reduced-motion slot mismatch. The decorative initial normal-motion slot entrance was intentionally removed. Subsequent motion remains, and the LOW coupled slot-removal timing behavior is accepted as nonblocking after operator visual inspection, not removed. The regression's cold-navigation and diagnostic-timing limits remain. This is a narrow implementation/acceptance disposition, not a new architecture requirement.

P5-08 — End-to-end verification — is next for Andrii under the unchanged roadmap. CR-1 and A-05 remain mandatory P5-08 gates without waiver; actual BFCache and live password challenge are unverified, with separate account-change approval required for the latter. P5-06 remains qualified, live multi-page pagination unverified, and all browser/CORS, CI, deployment, device-tracking and SDK-migration obligations remain. AWS stays on the Free Plan. **Production release is NOT AUTHORIZED.**

## ADR-011: Bounded manual retry for protected student listing

**Status:** Accepted — recorded 2026-11-30, P5-08.3i

**Context**

The backend contract (`docs/frontend-integration.md` at `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`, §§4–8) calls for bounded GET retries with exponential backoff and jitter when retrying transient failures, and waiting for `Retry-After` when supplied. Registration has no idempotency key. The contract does not set the frontend attempt count, numerical schedule or route-state lifetime. A gateway error or its header may not be observable in a browser.

**Decision**

- **Frontend parameters:** Only the protected listing GET uses this policy. One initial logical request has three manual retries shared across 429, 500–599, network and timeout. Use 1000/2000/4000 ms bases plus integer jitter from 0–25%; cap the local delay at 8000 ms, never the server delay. Measure the larger wait monotonically. Timers publish eligibility, not requests. The generic transport and each registration submission stay single-shot; ADR-009's independent first-401 replay is unchanged.
- **Operator-approved recovery:** Charge on admission. After a third failed retry, require explicit cursorless Refresh following a final wait of at least 8000 ms from settlement and any longer applicable server floor. An earlier ordinary nonretryable failure permits ordinary Refresh, not Retry. Guarded page publication ends its sequence.
- **Rejected publication:** Discard protected data without refunding a charge. After slot one or two, keep the count, replace the old page with a cursorless target, apply the next-slot backoff and allow only an explicit charged Retry. After slot three, apply the final wait and explicit Refresh rule.
- **Wait lifetime:** Benign revision changes preserve the budget. Genuine same-owner renewable expiry/recovery failure discards the sequence but retains any anonymous remaining server floor. If renewal finishes while blocked, eligibility alone cannot load students. Beyond-range waits remain closed for that owner. Hard retirement clears the restriction; there is no persistent or shared retry state.

**Consequences**

The transport normalizes browser-readable hints and the [adapter](../src/lib/api/README.md) forwards only current failure metadata. The [route controller](../src/lib/students/README.md) owns admission and exposes only safe retry phases to the UI. [P5-08 acceptance](p5-08-acceptance.md) records the verified scope and open release gates. This decision does not change ADR-009's authentication model or retroactively alter the dated deferrals above.

## P5-08.4b acceptance clarification — 2026-11-30

**Status:** P5-08.4b complete with **QUALIFIED** acceptance; P5-08 remains **IN PROGRESS**. The authoritative record is the [P5-08 acceptance record](p5-08-acceptance.md). This dated clarification does not rewrite ADR-009, ADR-010, ADR-011 or the earlier P5-05/P5-06/P5-07 clarifications.

The operator approved a reduced, risk-based cross-browser matrix: Chromium retains the full guarded development suite and the actual-BFCache diagnostic, while Firefox 157.0 and WebKit 27.2 receive targeted development and isolated-production smoke coverage of the highest-risk authentication, registration, neutral-rendering and protected-listing journeys. Full browser parity is not claimed.

Two defects were corrected in the working tree: W-01 gates registration fields and submission on a `useSyncExternalStore` hydration flag with a deterministic `false` server snapshot, without changing validation, trimming, payload or single-shot submission contracts; W-02 extends focus recovery to an ancestor that encloses the listing panel while leaving unrelated controls untouched. W-03 — sensitive-form input clearing during client navigation to login after a 403 sign-out — remains **OPEN** and fully deferred for this milestone after four additional development reproductions. Its full journey passed twice in WebKit and once in Firefox against isolated production builds, which does not establish that the race is fixed, that Strict Mode is the exclusive cause, that production is immune, or that the development test passed.

Actual Chromium BFCache now has accepted evidence for six executed local synthetic scenarios, with an independent review GO. Earlier "actual BFCache NOT VERIFIED" statements describe the pre-P5-08.4b checkpoints and are superseded only for that Chromium-local-synthetic scope; the original JSON is unavailable on this workstation, and Firefox, WebKit, deployed browsers and real devices remain unverified. P5-08.5 (localhost CORS) followed and is recorded below and in the P5-08 record.

CR-1 and A-05 are accepted only within the scopes described above and in the P5-08 record; they are not waived. Live `NEW_PASSWORD_REQUIRED`, deployed-origin and gateway 5xx/429 CORS, deployed Retry-After exposure, Node 24 CI and the Vercel Ignored Build Step remain open. AWS remains on the Free Plan, and **production release is NOT AUTHORIZED**.

## P5-08.5 acceptance clarification — 2026-11-30

**Status:** P5-08.5 complete with **QUALIFIED** acceptance of its explicitly verified localhost scope only; P5-08 remains **IN PROGRESS**. The authoritative record is the [P5-08 acceptance record](p5-08-acceptance.md). This clarification does not reopen the P5-08.4b disposition.

Seven bounded, non-mutating HTTP probes and three Chromium browser fetches were run against the documented development API. The documented localhost origin `http://localhost:3000` was granted on GET and POST preflight (allowing `Authorization` and `Content-Type`), on a public `GET /health` 200, and on an unauthenticated protected-endpoint 401; a non-allowed origin was rejected by the browser. No registration POST, credential, protected data, throttling or live authentication was used.

Preserved as **NOT VERIFIED**: true gateway 5xx/429 CORS, deployed-origin CORS, deployed `Retry-After` emission and its cross-origin browser exposure. `Access-Control-Expose-Headers` was absent on every observed response and `Vary: Origin` was absent; neither observation proves that a deployed path could never emit `Retry-After`. A backend/API Gateway exposure-configuration review is required before release. A-05 remains unwaived, and the deployed frontend origin remains P5-09 work.

P5-08.6 (live `NEW_PASSWORD_REQUIRED`) followed and is recorded below. AWS remains on the Free Plan, and **production release is NOT AUTHORIZED**.

## P5-08.6/P5-08.7 acceptance clarification — 2026-11-30

**Status:** P5-08.6 complete with **QUALIFIED manual acceptance** of the operator-executed scope; P5-08.7 **complete** after P5-08.7.1 navigation-test hardening. The local P5-08 implementation and regression work is complete; P5-08.8.1 prepares the pull request, and overall P5-08 closeout remains **PENDING** on PR merge plus actual Node 24 GitHub Actions execution and Vercel Ignored Build Step evidence. P5-08 remains **IN PROGRESS**. The authoritative record is the [P5-08 acceptance record](p5-08-acceptance.md).

The operator manually executed the live challenge with a dedicated development test account (`FORCE_CHANGE_PASSWORD`, verified email, enabled, `teachers` group): StructLab showed **Set a New Password** with New/Confirm fields and no email field; local empty/mismatch validation passed; after an interrupted first session and a subsequent attempt, **Update Password** completed and **Signed In** appeared with View Students, Back to playground and Sign Out; Cognito showed **Confirmed**; Sign Out returned to the empty form; the account was deleted. The exact live operation sequence, pending-field clearing, heading focus, live Cancel, live missing-attribute handling, clean console and the cause of the interruption remain unverified; synthetic evidence still covers the applicable behaviours. No further live authentication is authorized.

P5-08.7 executed the authoritative offline regression from the authorized tree: **1298/1298 unit tests (64 files)**, lint, typecheck, formatting and `git diff --check` all passed; the synthetic-configured and no-env isolated builds both succeeded with distinct `BUILD_ID`s and no `.env*` files; Chromium production smoke passed **8/8**; the W-01 registration production regression passed **1/1**. The initial one-worker development E2E was **94/95**: `auth.spec.ts:252` hit a Playwright strict-mode duplicate `array-canvas` during a real full-document navigation. P5-08.7.1 reproduced the failure **3/5**, confirmed the application renders exactly one canvas per document (a document-start observer and every failure snapshot showed one), and classified the duplicate as a **cross-document resolution artifact during the `location.assign` swap**, not a rendering defect. The smallest correction waits for the intended destination URL and its load state before asserting; it adds no `.first()`/`.nth()`, sleeps, retries, skips or weakened assertions. Three independent targeted runs passed 1/1 each, and the full development E2E then passed **95/95 (13 files, 0 skipped, 0 flaky)**. P5-08.7 is therefore complete, with the original failed execution preserved. AWS remains on the Free Plan, and **production release is NOT AUTHORIZED**.

P5-08.8.1 reconciled the final evidence without rerunning suites: unit 1298/1298, final Chromium development 95/95 (13 files), production smoke 8/8, W-01 registration 1/1, both isolated production builds, and lint/typecheck/format/diff all pass; the original 94/95 run and the pre-fix 2/5 reproduction are preserved. The four gitignored evidence manifests (11, 17, 82 and 25 entries) were re-verified. No pull request was created, no Vercel setting was changed, and no production authorization is implied. The mandatory P5-08 closeout gates are PR merge, actual Node 24 CI execution and Vercel Ignored Build Step evidence; deployed-origin/CORS/`Retry-After`, gateway 5xx/429, backend exposure review, live multi-page pagination and final release verification belong to P5-09. AWS remains on the Free Plan, and **production release is NOT AUTHORIZED**.

## P5-08 post-merge closeout reconciliation — 2026-11-30

**Status:** P5-08 **COMPLETE WITH QUALIFIED ACCEPTANCE**; P5-09 **IN PROGRESS**. This dated addendum supersedes the "pending" closeout statuses above without rewriting the historical P5-08.4b/P5-08.6/P5-08.7/P5-08.8.1 clarifications. The authoritative record is the [P5-08 acceptance record](p5-08-acceptance.md).

Read-only Git verification confirmed `dev/valentyn` at the PR #4 merge commit `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098`, with local `main`, `dev/valentyn`, `origin/main` and `origin/dev/valentyn` synchronized (0/0 divergence, clean tree); actual `origin/dev/andriy` remains at `8d9f90427c9a1c716b553ad4715c44d58e35d2dd`.

Operator-supplied post-merge evidence: PR #4 merged; PR Quality gate PASS; `main` workflow #9 SUCCESS (1m 36s); actual Node.js 24.22.3; CI unit 1298/1298 PASS. Vercel previews succeeded; the production deployments for PR #3 (`59a8d38`, ID `DrKTnM6kF`) and PR #4 (`f3c4ea8`, ID `D1GE6aovp`) were **Canceled** because the Ignored Build Step is configured to skip the build; the Node.js Version Override displayed 24.x instead of 26.x. The screenshots remain in the external operator conversation and were not independently inspected here.

Distinctions preserved: actual Node 24 GitHub Actions execution is verified; Vercel Node 24 override configuration is operator-observed; the **actual deployed Vercel Node 24 runtime is NOT VERIFIED**; production cancellation by the Ignored Build Step is verified; and a **successful production deployment of `f3c4ea8` is NOT VERIFIED and not implied** (an earlier successful production deployment may exist; canceling the current baseline's production build proves neither that it deployed nor that no deployment exists). The P5-08.8 closeout gates are satisfied, so P5-08 is complete with qualified acceptance.

No source, test, dependency, lockfile, workflow, build-config, environment, AWS or Vercel change was made. Remaining deployed-release gates — approved production HTTPS origin/CORS, production environment variables, backend `Retry-After` emission, separate API Gateway `Access-Control-Expose-Headers` exposure configuration (both unverified), true gateway 5xx/429 CORS, deployed Cognito device tracking, deployed Vercel Node 24 runtime, live multi-page pagination and final release verification — belong to P5-09. The backend CDK reference inspected read-only at `ede047e` (localhost-only CORS, no `Access-Control-Expose-Headers`) is reference configuration, not evidence of the deployed API Gateway or Cognito state. CR-1 and A-05 remain unwaived; W-03 remains OPEN/DEFERRED. AWS remains on the Free Plan and Vercel on Hobby. **Production release is NOT AUTHORIZED.**

## P5-09.4a configuration and deployment-decision clarification — 2026-11-30

This dated addendum preserves ADR-009/010/011 and historical pending observations above. P5-09.2 is **COMPLETE, configuration scope**; P5-09.3 is **COMPLETE, configuration and accepted read-only review scope**. Operator evidence now satisfies saved Production integration configuration, approved origin/domain, API Gateway CORS/exposure configuration and the actual Cognito **Don't remember** configuration gate. The accepted P5-09.3m review found no application Retry-After emission, but the contract only requires respecting a hint when present; no arbitrary header, backend change or CDK deployment is approved. Runtime emission/readability and true gateway error CORS remain mandatory NOT VERIFIED gates, without waiver.

At this planning checkpoint, candidate `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098` was verified on `main` with accepted P5-08 implementation; subsequent changes were documentation-only. One-off exact-SHA Production build options were to be evaluated before considering a separately approved temporary build-skip change. Domain assignment exposes a candidate publicly; execution, live operations and rollback require separate explicit approval. No deterministic safe observation method for true gateway 429/5xx or Retry-After was identified. P5-08 stayed COMPLETE WITH QUALIFIED ACCEPTANCE; CR-1/A-05 NOT WAIVED; W-03 OPEN / DEFERRED. Controlled deployment was not yet authorized at this checkpoint. AWS Free Plan and Vercel Hobby remained unchanged.

## P5-09.7 acceptance reconciliation — 2026-12-01

The [P5-09 acceptance record](p5-09-acceptance.md) supersedes the pre-deployment status above. The operator
reported a successful controlled Production deployment and qualified live acceptance. The observed client
navigation, reload, local logout and Back behaviour remain within ADR-009's per-document memory-only
model. They do not verify deployed renewal or BFCache. Node.js 24.x is shown in six deployed Functions'
metadata; direct build-time Node version evidence remains unverified under ADR-010.

ADR-011's accepted offline and guarded synthetic retry behaviour remains in scope. The observed
Production HTTP 401 passed CORS for that response and declared `retry-after` exposure. Actual emission,
browser readability of a present header and true gateway 429/5xx CORS remain mandatory and unverified.
The [P5-09 release checklist](p5-09-acceptance.md#mandatory-release-checklist) records scoped evidence
and outstanding requirements. The CDK reference/deployed CORS difference remains a follow-up, with no
infrastructure change approved here. CR-1 and A-05 are **NOT WAIVED**. AWS Free Plan and Vercel Hobby
are unchanged. **Final production release — NOT AUTHORIZED.**

## Phase 6 acceptance pointer — 2026-12-07

The [Phase 6 acceptance record](p6-acceptance.md) records the later CDK/CORS alignment, controlled AWS changes and qualified final review. CR-1's mandatory correction and deterministic offline verification are met; deployed clock rollback remains unverified. The combined A-05 renewal and retained server-wait Chromium scenario passed. Mandatory live A-05 response evidence and current Vercel Production provenance remain open. This clarification does not change ADR-009, ADR-010, or ADR-011 or rewrite the historical P5-09 observations. **CR-1 and A-05 are not waived. Final Production Release is NOT AUTHORIZED.**
