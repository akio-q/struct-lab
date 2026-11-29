# P5-05 Authentication Acceptance

**Checkpoint:** P5-05.6 — 2026-11-28

**Status:** P5-05 — COMPLETE WITH APPROVED VERIFICATION DEFERRALS.

**Next checkpoint:** P5-06 — Protected Student Listing.

This is the authoritative P5-05 closeout and handoff record. Implementation and currently authorized acceptance are complete; proceeding to P5-06 is permitted. **Production release is not authorized.** Pending gates below remain mandatory. This documentation-only checkpoint records prior evidence and explicit operator decisions; it performs no new authentication, test-suite or build execution.

## Baseline and implementation history

- Repository: `akio-q/struct-lab`, branch `dev/valentyn`.
- Local and remote implementation HEAD: `88892bb9008e1c15e481b441b1bc835c98754ac8`.
- `origin/main`: `52917a3eb1aca6a6498b0bdaa1a5e348a2278633`; ancestor of HEAD, 0 behind / 11 ahead; clean tree before documentation changes.
- Pinned backend: `ede047e8d2a2f188e5057e62ac0620dfb29c34b9` (reference baseline, not newly verified deployed state).

| Commit    | Completed work                                                          |
| --------- | ----------------------------------------------------------------------- |
| `067b891` | `docs(auth): record Cognito authentication architecture`                |
| `5b81f15` | `feat(auth): add Cognito SDK configuration and disposable storage`      |
| `a34829c` | `docs(auth): clarify Cognito device tracking constraints`               |
| `6c1781e` | `feat(auth): add isolated Cognito SDK adapter`                          |
| `11b1ff0` | `feat(auth): add private authentication runtime and session lifecycle`  |
| `22d68a6` | `feat(auth): add teacher login and password challenge UI`               |
| `1c210de` | `fix(auth): address audit findings and strengthen offline verification` |
| `88892bb` | `chore(runtime): standardize frontend on Node.js 24`                    |

## Completed implementation

- Exact `amazon-cognito-identity-js@6.3.22`, direct browser-only Cognito SRP, explicit disposable memory-only SDK storage, and an isolated SDK adapter.
- Private per-document runtime with sanitized React snapshots/actions, session generations, operation identities, token revisions and bounded authentication operations.
- On-demand single-flight token refresh primitives and immediate local logout.
- `NEW_PASSWORD_REQUIRED`, required-attribute handling and safe unsupported-challenge rejection.
- Hydration-safe `/login`, sensitive-form cleanup and browser lifecycle invalidation.
- Strengthened browser storage-isolation tests and test-server AWS network guard.
- Frontend Node.js 24 standardization under ADR-010.

Protected HTTP integration, HTTP 401 replay, authorization of student-list requests, pagination and the admin student list are **not implemented**. Refresh primitives are not evidence of live token renewal. The backend alone authorizes protected requests; `teacherHint` derives from access-token groups and is an untrusted UX hint.

## Offline verification — prior implementation-agent executions

These are the latest executed implementation results supplied for closeout, not new P5-05.6 executions:

| Verification                                    | Result                     |
| ----------------------------------------------- | -------------------------- |
| Local runtime                                   | Node 24.18.0; pnpm 11.14.0 |
| Vitest                                          | PASS — 795/795, 54 files   |
| Playwright                                      | PASS — 53/53               |
| Production browser smoke                        | PASS — 3/3                 |
| Normal production build                         | PASS                       |
| Isolated no-env production build                | PASS                       |
| Isolated synthetic-config production build      | PASS                       |
| Lint / typecheck / formatting / Git diff checks | PASS                       |
| Frozen-lockfile offline installation            | PASS                       |

Automated Cognito tests used synthetic fixtures with unmatched live traffic blocked. Prior production smoke includes mobile/reduced-motion coverage. These results do not establish deployed behavior or actual BFCache restoration.

## Independent P5-05.5c review

At baseline `88892bb`, the independent review returned **PASS WITH LIMITATIONS**, with no confirmed blocking authentication code defects. The Plan-mode reviewer inspected source and available evidence; it **did not independently execute test suites**.

| Finding                                  | Review status                          |
| ---------------------------------------- | -------------------------------------- |
| F-01 navigation confirmation             | CLOSED                                 |
| F-03 storage-isolation coverage          | CLOSED                                 |
| F-05 stale README                        | CLOSED                                 |
| Server network guard defects             | CLOSED                                 |
| Original `teacherHint` statement         | CORRECTED — access token, not ID token |
| ADR-010                                  | PASS                                   |
| F-02 admin navigation/API classification | DEFERRED — required in P5-06           |
| F-04 actual BFCache                      | NOT VERIFIED                           |

The guard remains a targeted AWS denylist, not a universal network sandbox. Storage `afterEach` checks run before context teardown, not during or after it. The review did not approve BFCache deferral; the operator subsequently approved it explicitly as recorded below.

## Manual live frontend acceptance — operator evidence, 2026-11-28

Environment: local Next.js development server at `http://localhost:3000/login`, existing deployed Cognito configuration, and an existing enabled, confirmed test account in the exact `teachers` group. No AWS configuration/account-plan changes or Cognito user creation, deletion, password reset or attribute changes occurred. This records operator observations, not new agent-run live verification. No account identifiers, credentials, payloads, JWTs, Cognito session values or credential-bearing screenshots are included.

| Scenario                 | Result and evidence                                                                                                                                                                                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup/configuration    | PASS — configured sign-in form rendered; establishes local frontend readiness, not by itself backend connectivity.                                                                                                                                                                                              |
| Desktop UI               | PASS — rendered correctly. Manual mobile acceptance NOT RUN; prior automated mobile/reduced-motion smoke passed.                                                                                                                                                                                                |
| Empty form               | PASS — “Enter your email address.” and “Enter your password.”, invalid-field highlighting, focus on email. No-request behavior is automated-test evidence, not independently observed in the manual screenshot.                                                                                                 |
| Failed live sign-in      | PASS — initial attempt: first Cognito request HTTP 200, second HTTP 400, `NotAuthorizedException`, “Incorrect username or password.” UI showed only “Sign-in could not be completed.” Both inputs cleared. The exact root cause of rejection was not independently established; a subsequent attempt succeeded. |
| Live Cognito SRP sign-in | PASS — subsequent real SDK sign-in displayed Signed In, Back to playground and Sign Out. Verifies Cognito authentication, not protected API authorization.                                                                                                                                                      |
| Authenticated state      | PASS — authenticated panel replaced the sign-in form.                                                                                                                                                                                                                                                           |
| Client navigation        | PASS — application link to playground, then browser history back; same-document signed-in state preserved.                                                                                                                                                                                                      |
| Tab isolation            | PASS — operator confirmed new tab unauthenticated while original tab stayed signed in.                                                                                                                                                                                                                          |
| Reload                   | PASS — operator confirmed reload returned to sign-in without session restoration.                                                                                                                                                                                                                               |
| Local logout             | PASS — after signing in again, Sign Out immediately returned to login. Local logout does not remotely revoke JWTs.                                                                                                                                                                                              |

## Explicit operator-approved deferrals — 2026-11-28

| Item                         | Accurate status and required follow-up                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actual BFCache               | **NOT VERIFIED — deferred to P5-08 with explicit operator approval. Mandatory unresolved production-release gate, not waived.** Three Chromium diagnostic scenarios did not observe `pageshow.persisted === true`; masked reasons do not identify a cause. Simulated lifecycle events and ordinary document restoration are not actual BFCache evidence. |
| Live token refresh           | **NOT VERIFIED — deferred to P5-06 with explicit operator approval.** Verify actual renewal through protected API integration; existing offline runtime/SDK refresh tests passed but do not demonstrate real renewal.                                                                                                                                    |
| Live `NEW_PASSWORD_REQUIRED` | **NOT VERIFIED — deferred to P5-08 with explicit operator approval.** Synthetic SDK/browser challenge tests passed. Any account creation, password reset or user modification requires separate explicit approval; do not modify the existing teacher solely to induce this challenge.                                                                   |
| Node.js                      | Frontend Node 24.x accepted under ADR-010; local 24.18.0 verification passed. Frontend Node 22: **NOT VERIFIED — SUPERSEDED**. Backend Lambda `nodejs22.x` unchanged. Updated GitHub Actions execution **NOT VERIFIED**; actual Vercel Node 24 runtime remains P5-09.                                                                                    |

## Remaining work and release gates

### P5-06 — Protected Student Listing (next; not implemented here)

- Correct F-02: distinguish legitimate admin document/RSC navigation from protected API traffic without weakening the E2E guard or blanket-whitelisting `/admin`.
- Implement protected listing and pagination; integrate private credential capabilities with the API client.
- Implement at most one protected GET replay after the first observable HTTP 401, preserving generation/revision guards and conditional invalidation. Preserve generic API/public registration no-retry semantics.
- Clear protected data/cursors on invalidation and forbidden responses; reject obsolete responses.
- Verify backend teacher authorization and live token refresh. Test nonteacher rejection with approved existing accounts where available; do not infer authorization from group hints or sign-in success.

### P5-07 — Navigation and security hardening

- Reassess/address moderate minimatch advisory `GHSA-g3hv-75wg-m249`.
- Address the existing array-canvas reduced-motion hydration warning.

### P5-08 — End-to-end verification

- Actual BFCache verification remains a mandatory release gate.
- Live `NEW_PASSWORD_REQUIRED`, subject to separate approval for any account changes.
- Remaining browser compatibility checks and gateway-generated error CORS verification; unresolved deployment-specific CORS behavior also gates P5-09.

### P5-09 — Frontend deployment and final release verification

- Verify actual Vercel Node 24 runtime; document production environment setup.
- Obtain production HTTPS origin/CORS approval; complete deployed gateway-error CORS acceptance.
- Verify deployed Cognito device tracking remains disabled; enabled or unverifiable state blocks acceptance pending separately approved resolution.
- Complete deployment configuration documentation and final production release verification. This closeout changes no AWS or Vercel settings.

### SDK lifecycle obligation

SDK support ends **2027-03-01**. If operation continues after submission, migration target remains **2027-02-15**, before end of support. Migration owner remains **unassigned**. ADR-009's seven decisions, device-tracking clarification and ADR-010 remain in force; the full P5-05/P5-06 scope is not complete while P5-06 is pending.
