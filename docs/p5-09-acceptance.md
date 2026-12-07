# P5-09 — Frontend deployment: acceptance and closeout record

**2026-12-01 · P5-09.7g — DOCUMENTATION AND LOCAL VERIFICATION ACCEPTED WITHIN RECORDED SCOPE.**

- **Controlled deployment — SUCCESSFUL.**
- **Live functional acceptance — QUALIFIED PASS.**
- **Final production release — NOT AUTHORIZED.**
- **CR-1 and A-05 — NOT WAIVED.**

**Later closeout (2026-12-07):** Git history records the P5-09 documentation merges through PRs #5 and #6. The [Phase 6 acceptance record](p6-acceptance.md) provides the subsequent scoped public API and guarded Chromium results, review verdict, and current release-evidence boundaries. The deployment identity and observations below remain historical P5-09 evidence.

## Stage completion

| Stage   | Status within approved scope                                                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P5-09.1 | COMPLETE — deployment preparation, per operator handoff.                                                                                                                                                                                                      |
| P5-09.2 | COMPLETE — saved Vercel configuration.                                                                                                                                                                                                                        |
| P5-09.3 | COMPLETE — saved AWS/Cognito configuration and accepted P5-09.3m read-only backend review.                                                                                                                                                                    |
| P5-09.4 | COMPLETE — controlled Production deployment of the approved SHA, per operator handoff.                                                                                                                                                                        |
| P5-09.5 | COMPLETE — live functional verification with **QUALIFIED PASS**, including manually confirmed pagination.                                                                                                                                                     |
| P5-09.6 | COMPLETE — gate review and disposition, per operator handoff; outstanding gates remain open.                                                                                                                                                                  |
| P5-09.7 | Documentation preparation and corrections complete. Independent re-review and required local checks passed and were accepted by the operator. Status-update validation precedes commit approval; commit, PR, merge and final Git synchronization are pending. |

## Evidence provenance and deployed revision

| Item                             | Recorded state                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production URL                   | <https://struct-lab-playground.vercel.app>                                                                                                          |
| Controlled Production deployment | `5gNpmHWmK`, **Ready** at the operator's last verification.                                                                                         |
| Accepted deployed SHA            | `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098` (PR #4 merge).                                                                                           |
| P5-09.7 repository baseline      | `5fe51b28422b72d9bd00d402f368d246ebd39cab` (PR #5 merge). The committed diff from the deployed SHA contains eight Markdown files only.              |
| Post-PR #5 Preview               | A new Preview was confirmed by the operator. The accepted Production deployment remained Ready.                                                     |
| Runtime                          | Operator-confirmed Node.js **24.x** in metadata for **six deployed Vercel Functions**. Direct build-time Node version evidence is **NOT VERIFIED**. |
| Hosting                          | Existing Production environment on **Vercel Hobby** and **AWS Free Plan**.                                                                          |

Read-only Git verification confirmed a clean `dev/andriy` at the baseline SHA before documentation edits.
Local `main`, the three remote-tracking refs, and all three actual remote branch heads matched; divergence
against `origin/main` and `origin/dev/andriy` was 0 behind / 0 ahead. Git history confirms the PR #5 merge;
all three PR checks passed per the operator handoff. Preview, Production and live behaviour below are
operator-reported; no cloud dashboard, screenshots, build logs or live responses were independently
re-inspected during this closeout. The earlier skipped PR #4 Production build remains historical evidence;
the later controlled deployment of that SHA is a separate event.

The [P5-08 record](p5-08-acceptance.md) is authoritative for its historical automated tests, isolated local
builds, Chromium BFCache and Node 24 GitHub Actions evidence. Those results retain their original scope;
P5-09.7 local verification is recorded separately below. P5-08's local build-time Node 24 evidence does
not establish the Vercel build-time version.

## P5-09.2 — saved Vercel configuration

Operator-confirmed settings from 2026-11-30:

- Project `struct-lab`, connected to `akio-q/struct-lab`, **Hobby**, production branch `main`.
- Approved HTTPS origin: `https://struct-lab-playground.vercel.app`; domain verified and assigned to Production.
- At the configuration checkpoint, the November 9 deployment was the Ready Production deployment. The later controlled deployment is recorded above.
- Framework Next.js; build `pnpm build`; install `pnpm install --frozen-lockfile`; output Next.js default; root repository root; Basic build machine (2 vCPUs, 8 GB).
- Node.js Project Settings changed from 26.x to **24.x** under explicit operator approval. The Ignored Build Step was recorded as **Only build pre-production** at the configuration checkpoint.
- The four variables below were configured with **Production-only** scope and cross-checked by the operator against AWS and local configuration. No Preview or Development integration variables were added.

| Public variable name               | Purpose                                    |
| ---------------------------------- | ------------------------------------------ |
| `NEXT_PUBLIC_API_BASE_URL`         | API origin                                 |
| `NEXT_PUBLIC_COGNITO_REGION`       | Cognito region                             |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | User Pool identifier                       |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID`    | Public App Client identifier, not a secret |

The live journeys demonstrate the integration was usable on the accepted Production deployment. They do not independently attest to build-time inlining or the exact build environment; the prior GitHub Actions Node 24.22.3 result is CI evidence only. The six Functions' runtime metadata establishes their configured deployed major; no direct request-time Node version measurement is claimed.

## P5-09.3 — saved AWS and Cognito configuration

Operator evidence: **AWS Free Plan** active; displayed credits **$160.00** (dated observation, not a spending guarantee). Existing HTTP API `structlab-test-api`, `eu-north-1`, stage `$default`, Automatic Deployment enabled.

Previously, CORS allowed only `http://localhost:3000` and exposed no headers. Separately approved changes added `https://struct-lab-playground.vercel.app` to Allow-Origin and `retry-after` to Expose-Headers. The localhost origin, GET/POST methods, `content-type`/`authorization` request headers, Max-Age 300, Allow-Credentials false and automatic deployment were preserved.

The operator confirmed saved configuration and a new automatic deployment attached to the existing stage: **`4mpp9h` → `fzt1oe`**, displayed timestamp **2026-11-30 22:40, operator-local time**. No new AWS resources were created. This verifies deployed **configuration**, not actual response headers, emission or browser readability.

Operator-confirmed existing Cognito configuration:

- User Pool in `eu-north-1`; App Client `structlab-dev-client`; no client secret.
- SRP and token refresh flow enabled; authentication session duration 3 minutes.
- Access token 15 minutes; ID token 60 minutes; refresh token 7 days.
- Token revocation and prevent-user-existence-errors enabled.
- Actual deployed device tracking: **Don't remember**. **ADR-009 device-tracking configuration gate: SATISFIED** on operator evidence.

No Cognito settings or users were changed in P5-09.4a.

## Accepted P5-09.3m backend review

Backend at review: branch `main`, HEAD `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`, clean working tree. Paths below are relative to `struct-lab-backend/` at that commit.

| Finding                                                                                                   | Preserved source reference                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No application-generated `Retry-After`; no fixed/calculated/forwarded value                               | `src/lib/http.ts:11–22` emits JSON/no-store headers only; `src/handlers/health.ts:11–22` does likewise                                                             |
| No application 429/503 path; caught listing/initialization failures become generic 500 without the header | `src/handlers/list-students.ts:19–49,61–62`; `src/students/repository.ts:35–55` does not forward service headers                                                   |
| Registration failures likewise lack the header; application auth 401/403 is distinct from gateway errors  | `src/handlers/create-student.ts:27–61,74–75`; `src/lib/auth.ts:160–169`                                                                                            |
| Tests assert existing response headers and generic 500s, not `Retry-After` emission                       | `test/http.test.ts:10–35`; `test/list-students.test.ts:167–190`; `test/create-student.test.ts:312–335`                                                             |
| Contract says respect `Retry-After` **when present**, not emit it on every transient error                | `docs/frontend-integration.md:714–724`; frontend [ADR-011](decisions.md#adr-011-bounded-manual-retry-for-protected-student-listing)                                |
| Gateway emission guarantees UNKNOWN; gateway-generated error CORS unverified                              | `docs/frontend-integration.md:677–680,707–729`                                                                                                                     |
| CDK still has localhost-only origin and no exposeHeaders                                                  | `lib/environments.ts:49`; `lib/struct-lab-stack.ts:302–315`                                                                                                        |
| Historical artifact correspondence supported, current deployed hashes not independently verified          | `docs/manual-deployment.md:63–65,397–405,494`; source matches documented health hotfix `66d7a4c`, with only health no-store added since packaging commit `7b7f931` |

Absent emission is **not a demonstrated violation** of the conditional contract. No arbitrary header should be added merely to manufacture evidence. No backend implementation or CDK deployment change is authorized. The CDK/manual configuration difference is reference/deployment drift, not a failed cloud update; a minimal later documentation/reference-alignment follow-up requires separate approval.

Emission, exposure configuration, actual response CORS and JavaScript readability are separate. Configuring Expose-Headers neither creates `Retry-After` nor guarantees CORS on gateway-generated 401/403/429/5xx. A 401 observation does not establish 429/5xx behaviour. Current Lambda artifact provenance remains a verification follow-up, not a new confirmed code defect.

Frontend fallback remains accepted only within its offline/synthetic scope: three manual retries with 1000/2000/4000 ms bases and up to 25% jitter, larger observable server waits respected, final recovery minimum 8000 ms. Missing hints leave local backoff active; hidden responses are network failures. Registration remains single-shot. See `src/lib/api/README.md:37–50,112` and `src/lib/students/README.md:95–117`.

## Live functional acceptance

These are prior manual operator observations on the accepted Production deployment, separate from the
automated and local evidence in P5-08.

| Scenario                                             | Reported outcome and scope                                                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playground                                           | **PASS** — array, stack, queue, deque and doubly linked list.                                                                                                                 |
| Public student registration                          | **PASS** — DynamoDB persistence confirmed by the operator.                                                                                                                    |
| Teacher authentication and protected student listing | **PASS** for the exercised sign-in and listing journey.                                                                                                                       |
| Client navigation, reload and local logout           | **PASS** — client navigation preserves the document session, reload clears it, and logout retires it locally without remote token revocation.                                 |
| Back navigation                                      | **PASS** within the approved memory-only session architecture. Actual deployed BFCache restoration was not established.                                                       |
| Production-origin HTTP 401 CORS                      | **PASS** for the observed response only. `Access-Control-Expose-Headers` included `retry-after`; this does not establish header emission or browser readability when present. |
| Live multi-page pagination                           | **PASS** by manual confirmation: first page **20** records, second page **1** record. This does not add a live wire-level assertion about the opaque cursor.                  |

### Retained demonstration data

Valentyn explicitly approved retaining **21 records** in the existing `StructLabStudents-dev` DynamoDB
table for the project defense: **3** previously existing records, **1** P5-09 Deployment Test record and
**17** Pagination Test fixtures. This is intentional retention and the last operator-confirmed count.
No database query, deletion, cleanup or new fixture creation was performed in P5-09.7.

## P5-09.7 — documentation review and local verification

### P5-09.7d — independent documentation re-review

**PASS.** The independent re-review confirmed all seven prior findings (DOC-01 through DOC-07:
three MAJOR and four MINOR) were resolved. No findings remained open and no new documentation
defects were identified. The reviewer checked eleven Markdown files, 134 outbound local links,
8 inbound local links and 35 anchor references. All link and anchor checks and targeted Prettier
checks for all eleven files passed. This evidence applies to the reviewed diff before the
P5-09.7g status update.

### P5-09.7e — final offline pre-commit verification

**PASS** on Node.js 24.13.1 and pnpm 11.14.0. Commands ran in this order:

| Command                     | Result                                                                      |
| --------------------------- | --------------------------------------------------------------------------- |
| `pnpm lint`                 | **PASS**, exit 0                                                            |
| `pnpm typecheck`            | **PASS**, exit 0                                                            |
| `pnpm test`                 | **PASS**, exit 0 — 64/64 files, 1298/1298 tests passed, 0 failed, 0 skipped |
| `pnpm format:check`         | **PASS**, exit 0                                                            |
| `git diff --check`          | **PASS**, exit 0                                                            |
| `git diff --cached --check` | **PASS**, exit 0                                                            |

The independently reviewed working-tree diff remained unchanged throughout P5-09.7e.

### P5-09.7f.1 — final local phase checkpoint verification

Both commands passed in order on Node.js 24.13.1 and pnpm 11.14.0:

1. **`pnpm test:e2e` — PASS, exit 0.** Default Chromium project only (Playwright 1.64.1, Chromium
   revision 1248), six workers, 45.5 seconds. 95 discovered, 95 passed, 0 failed, 0 skipped, 0 flaky
   and 0 retried. The suite used localhost, synthetic Cognito configuration, mocked API responses
   and the existing isolation guards. No separate compatibility, production-smoke or native
   BFCache suite ran.
2. **`pnpm build` — PASS, exit 0.** Next.js 16.4.6 with Turbopack completed compilation, TypeScript
   verification and static generation. Static routes: `/`, `/_not-found`, `/admin/students`,
   `/login` and `/register`. No live integration environment was supplied. This local build does
   not establish direct Vercel build-time Node evidence, independent Production inlining or
   deployed acceptance.

P5-09.7f was blocked before either command ran because Next.js could fetch Google Fonts during
compilation. For P5-09.7f.1, the operator approved only the public font requests. A temporary
process-scoped proxy allowed `fonts.googleapis.com` and `fonts.gstatic.com`; Next.js telemetry was
disabled and the existing browser and server isolation guards were preserved.

| Command | Stylesheet host tunnels established | Font asset host tunnels established | npm registry tunnels blocked |
| ------- | ----------------------------------: | ----------------------------------: | ---------------------------: |
| E2E     |                                   2 |                                   0 |                            2 |
| Build   |                                   2 |                                  12 |                            1 |

These counts measure tunnels, not HTTP requests or font cache hits. The repository and installed
lockfiles remained byte-identical. No dependency upgrade, persistent configuration change or
access to AWS, Cognito, Vercel, DynamoDB or a live backend occurred.

## Remaining verification and release gates

### Mandatory release checklist

| Requirement                                                                                     | Status and evidence boundary                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Approved Production origin/domain, saved integration variables and Node.js 24.x project setting | **PASS — operator configuration evidence.** Saved values do not verify build execution or inlining.                                                                                                                                                                  |
| Deployed API Gateway origin allowlist and `retry-after` exposure configuration                  | **PASS — operator deployed-configuration evidence** for `fzt1oe`. The accepted P5-09.3m read-only review is separate source evidence; neither establishes HTTP response behavior.                                                                                    |
| Deployed Cognito **Don't remember**                                                             | **PASS — operator evidence.** The ADR-009 configuration gate is satisfied.                                                                                                                                                                                           |
| Actual Production-origin response CORS                                                          | **PASS for the observed HTTP 401 only.** This is scoped operator evidence; no blanket response-CORS pass is recorded.                                                                                                                                                |
| Actual deployed `Retry-After` emission                                                          | **NOT VERIFIED.** Gateway/provider guarantees remain unknown.                                                                                                                                                                                                        |
| Browser readability of a present `Retry-After` header                                           | **NOT VERIFIED.** The exposure declaration on the observed 401 does not establish JavaScript readability of a present header.                                                                                                                                        |
| True gateway-generated 429/5xx CORS                                                             | **NOT VERIFIED.** The observed 401 cannot establish these response paths.                                                                                                                                                                                            |
| Direct Vercel build-time Node.js 24 evidence                                                    | **NOT VERIFIED.** Local builds, the Node 24 CI run, and deployed Function metadata do not establish the Vercel build-time version.                                                                                                                                   |
| Independent Production inlining evidence                                                        | **NOT VERIFIED.** The live journeys establish usable integration within their observed scope.                                                                                                                                                                        |
| Applicable request-time Node runtime evidence                                                   | **Scoped evidence:** the operator confirmed Node.js 24.x metadata for six deployed Functions. Direct request-time version measurement is **NOT VERIFIED**; assess any further applicable runtime evidence against deployment artifacts and the existing requirement. |
| Live multi-page pagination                                                                      | **PASS — manual operator confirmation:** 20 records on page one, 1 on page two. No wire-level cursor assertion.                                                                                                                                                      |
| Final deployed release verification                                                             | **OPEN.** The controlled deployment and qualified live result do not complete final verification.                                                                                                                                                                    |
| Explicit operator authorization for final production release                                    | **OPEN — NOT AUTHORIZED.**                                                                                                                                                                                                                                           |

No deterministic safe method for producing a true gateway 429/5xx or a real `Retry-After` response has
been identified within the approved scope. Naturally occurring eligible responses may provide evidence
under separate approval; do not induce throttling, outages or DynamoDB/Lambda failures to obtain it.

### Scoped acceptance and residual verification limits

| Item                                             | Status and boundary                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P5-08 implementation, regression, and Node 24 CI | **Historical accepted evidence.** P5-08 is complete with qualified acceptance. The automated tests, isolated builds, and reduced browser matrix retain their scopes; Node 24 CI passed on operator evidence.                                                          |
| CR-1                                             | **NOT WAIVED.** Deterministic offline regressions verify the expiry latch after clock rollback, replacement expiry, and epoch stability. Deployed clock rollback was not verified.                                                                                    |
| A-05                                             | **NOT WAIVED.** Offline and guarded synthetic-browser verification accepts the manual retry/backoff policy. The mandatory deployed-response evidence remains unverified; the combined renewal-wait-to-explicit-load browser path remains unexecuted.                  |
| Actual deployed token renewal                    | **NOT VERIFIED.** The stopped repeat attempt produced no acceptance result. P5-06 qualified manual evidence still stands.                                                                                                                                             |
| Actual deployed BFCache restoration              | **NOT VERIFIED.** Six native Chromium BFCache restorations on a local build with synthetic services and data remain accepted; this does not extend to Firefox, WebKit, deployed browsers, real Safari, physical mobile, or password-challenge BFCache input coverage. |

The [P5-08 BFCache record](p5-08-acceptance.md#actual-bfcache) retains the operator evidence and independent
GO. The guarded browser diagnostic counts restoration only when Back returns to the original document and
a browser-generated `pageshow` has `persisted === true`. The original JSON was unavailable to the
P5-09.7b reviewer and was not reverified. No browser diagnostic was rerun.

The operator stopped the repeated deployed-renewal attempt that required approximately 15 minutes of
waiting. In the earlier [P5-06 qualified manual observation](p5-06-acceptance.md#manual-live-acceptance--operator-report-2026-11-29),
the local frontend used the live development backend; token exchange, first-401 replay and offline
failure traffic were not independently captured.

The [P5-05](p5-05-acceptance.md), [P5-06](p5-06-acceptance.md) and [P5-08](p5-08-acceptance.md)
records preserve their historical findings and evidence limits, including the qualified localhost CORS
and live `NEW_PASSWORD_REQUIRED` scopes, limited Firefox/WebKit coverage and gaps in live authorization
and recovery evidence. No mandatory release gate was closed or waived by this documentation checkpoint.

### Deferred observations and follow-up

| Item                              | Status and boundary                                                                                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W-03                              | **OPEN / DEFERRED** — sensitive input cleared on WebKit development re-login. No exclusive cause was established. Reopen for production/deployed Safari or WebKit reproduction or materially related auth lifecycle changes. The exercised isolated production journeys do not establish a fix. |
| W-04                              | **OPEN / UX OBSERVATION** — scroll jump after **Load More**, reported by the operator. Root cause unknown; no diagnosed implementation defect or fix.                                                                                                                                           |
| Permissions-Policy warnings       | Source not established; no demonstrated functional defect.                                                                                                                                                                                                                                      |
| Backend CDK / deployed CORS drift | **Follow-up** — reconcile the localhost-only CDK reference and missing `exposeHeaders` with deployed settings under separate approval. Current Lambda artifact hashes were not independently verified.                                                                                          |

#### SDK migration lifecycle

Ownership remains **UNASSIGNED**. Under [ADR-009](decisions.md#adr-009-browser-only-cognito-srp-authentication-with-ephemeral-session-state),
if operation continues after submission, migration to a supported solution must be completed before
support ends on **2027-03-01**. **2027-02-15** remains the proposed completion target.

## Closeout and follow-up

The pre-deployment proposal is historical (retained in the PR #5 Git baseline). Further deployment, live
verification, data operations or rollback require separate operator approval. For a serious deployed
regression, stop the affected verification, preserve sanitized evidence and follow the
[rollback guidance](deployment.md#rollback). Hosting rollback does not change Git or undo backend/data
operations.

Next action: validate this status-update diff and obtain explicit operator approval before staging or
committing. The closeout commit, push, PR, merge and final Git synchronization remain pending.
**Final production release — NOT AUTHORIZED.**
