# P5-09 — Frontend deployment: INTERIM acceptance record

**2026-11-30 · P5-09.4a · IN PROGRESS. Not final acceptance. Controlled deployment and final production release are NOT AUTHORIZED.**

P5-09.2 is **COMPLETE, configuration scope**. P5-09.3 is **COMPLETE, configuration and accepted P5-09.3m read-only review scope**. Neither status closes the live-response gates below. P5-08 remains **COMPLETE WITH QUALIFIED ACCEPTANCE**; CR-1 and A-05 are **NOT WAIVED**; W-03 remains **OPEN / DEFERRED**.

## Evidence provenance and verified candidate

Cloud observations below are operator-provided evidence from 2026-11-30. External screenshots were not independently inspected by OpenCode; no local screenshots, logs, deployment artifacts or environment values were created or inferred. The backend findings are preserved from the accepted P5-09.3m review in this session, not a repeated audit.

Read-only frontend verification before editing confirmed:

- Branch `dev/valentyn`; HEAD and tracking/actual remote branch `4b664505b6412130ee381e13fb579cfb917ec114`.
- Tracking/actual remote `main`: `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098`.
- Clean working tree/index; 1 ahead / 0 behind `origin/main`, 0/0 against `origin/dev/valentyn`.
- `origin/main..HEAD` changes only seven Markdown files (+118 / -44): CHANGELOG, README, architecture, decisions, deployment, P5-08 acceptance and roadmap. No application, test, dependency, workflow or build-configuration difference.

**Recommended deployment candidate: `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098`.** This is the PR #4 merge commit on verified `main`; CR-1 (`473b90f`), A-05 (`cb8d94a`) and navigation hardening (`c79d915`) are ancestors. The [P5-08 acceptance record](p5-08-acceptance.md) preserves accepted implementation, regression and post-merge CI evidence. Later changes are documentation-only; selecting this candidate does not authorize deployment or claim a successful production deployment of it.

## P5-09.2 — saved Vercel configuration

Operator-confirmed settings:

- Project `struct-lab`, connected to `akio-q/struct-lab`, **Hobby**, production branch `main`.
- Approved HTTPS origin: `https://struct-lab-playground.vercel.app`; domain verified and assigned to Production.
- Earlier production deployment from November 9 remains **Ready**. No Vercel production deployment was performed during P5-09.
- Framework Next.js; build `pnpm build`; install `pnpm install --frozen-lockfile`; output Next.js default; root repository root; Basic build machine (2 vCPUs, 8 GB).
- Node.js Project Settings changed from 26.x to **24.x** under explicit operator approval. Ignored Build Step remains **Only build pre-production**.
- The four variables below were configured with **Production-only** scope and cross-checked by the operator against AWS and local configuration. No Preview or Development integration variables were added.

| Public variable name               | Purpose                                    |
| ---------------------------------- | ------------------------------------------ |
| `NEXT_PUBLIC_API_BASE_URL`         | API origin                                 |
| `NEXT_PUBLIC_COGNITO_REGION`       | Cognito region                             |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | User Pool identifier                       |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID`    | Public App Client identifier, not a secret |

Saved variables and Node settings are configuration evidence only. Actual Production build-time inlining, Vercel Node 24 execution and applicable request-time runtime remain **NOT VERIFIED**. The prior GitHub Actions Node 24.22.3 evidence does not establish Vercel execution. A fresh Production build is required; do not promote an old Preview artifact lacking these variables.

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

## Interim acceptance and remaining gates

| Item                                                                   | Status / evidence class                                                                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| P5-08 implementation/regression and actual Node 24 CI                  | **QUALIFIED / historical accepted evidence**, unchanged; no reruns                                                                               |
| Origin approval, domain assignment, Production variables, Node setting | **PASS / operator configuration evidence**; actual inlining and execution unverified                                                             |
| API origin allowlist and retry-after exposure configuration            | **PASS / operator deployed-configuration evidence** (`fzt1oe`); not HTTP behaviour                                                               |
| Deployed Cognito Don't remember configuration                          | **PASS / operator evidence**; ADR-009 configuration gate satisfied                                                                               |
| Actual production-origin response CORS                                 | **NOT VERIFIED / mandatory deployed-response gate**                                                                                              |
| Actual deployed Retry-After emission                                   | **NOT VERIFIED / mandatory deployed-response gate**; provider guarantees UNKNOWN                                                                 |
| Actual browser-readable Retry-After                                    | **NOT VERIFIED / mandatory deployed-response gate**, distinct from configured exposure                                                           |
| True gateway-generated 429/5xx CORS                                    | **NOT VERIFIED / mandatory deployed-response gate**                                                                                              |
| Actual Vercel Node 24 build execution and Production inlining          | **NOT VERIFIED / mandatory deployment evidence**                                                                                                 |
| Applicable request-time Node runtime                                   | **NOT VERIFIED**; evaluate actual deployment artifacts and authoritative requirements if entirely static; not prematurely PASS or NOT APPLICABLE |
| Live multi-page pagination                                             | **NOT VERIFIED / mandatory final acceptance gate**                                                                                               |
| Final deployed frontend acceptance                                     | **NOT VERIFIED / mandatory final acceptance gate**                                                                                               |
| Other recovery/evidence limitations                                    | **QUALIFIED / NOT VERIFIED as individually recorded** in P5-06/P5-08; no new waiver                                                              |
| W-03                                                                   | **OPEN / DEFERRED**; reopen for production/deployed WebKit reproduction or materially related auth lifecycle changes                             |
| SDK migration ownership                                                | **OPEN**; owner unassigned, target 2027-02-15, support ends 2027-03-01                                                                           |
| Controlled deployment / final production release authorization         | **NOT AUTHORIZED**, separate decisions                                                                                                           |

Historical reduced browser coverage, six Chromium local synthetic BFCache scenarios, unavailable original BFCache JSON, qualified live challenge and incomplete live/offline recovery details remain unchanged. No overlapping test totals are aggregated; original failures and navigation hardening remain in P5-08. CR-1/A-05 are NOT WAIVED.

No deterministic safe method for producing true gateway 429/5xx or an actual `Retry-After` response has been identified under the existing constraints. Approved ordinary health/preflight/unauthenticated checks can assess their own response classes only. Naturally occurring eligible responses may supply evidence during separately approved acceptance; do not induce throttling, outages or DynamoDB/Lambda failures. If unavailable, retain the mandatory gates for separate operator resolution, not an automatic waiver or downgrade.

## Controlled deployment proposal — approval required

Planning may proceed; **execution is NOT AUTHORIZED**. No new implementation prerequisite was identified by P5-09.3m. Unresolved runtime gates remain final-release blockers and explicit acceptance conditions, not implied waivers for deployment.

Evaluate mechanisms in this order without assuming dashboard capability:

1. Manual Vercel deployment by exact candidate SHA using `main`/Production configuration, **if supported** and if one fresh Production build can be triggered without permanently enabling automatic production builds.
2. Redeployment of the canceled production entry for exact candidate `f3c4ea8` (previously displayed ID `D1GE6aovp`), **if available**, confirming it performs a fresh build with current Production variables rather than reusing an older artifact.
3. Only if neither suitable one-off mechanism exists, request separate approval for a temporary Ignored Build Step change. Define the narrow window, avoid unrelated triggers, restore **Only build pre-production** and verify restoration. Do not assume a bypass exists.

Before execution the operator must approve the exact mechanism, SHA, one-deployment scope and public exposure; reconfirm remote `main`, Production variable scope, Node 24.x, existing Hobby project/domain, and a preserved rollback target. Abort if any cannot be confirmed. Do not promote an old Preview artifact. No new resources, paid options or backend deployment are authorized.

**Assigning the new deployment to the Production domain makes the candidate publicly accessible, even while formal production release acceptance is NOT AUTHORIZED.** Operator approval must explicitly acknowledge this exposure and the open gates.

Record the existing November 9 Ready deployment's exact identity before execution and preserve it. Verify the resulting deployment SHA/environment, resolved build Node version, fresh build and Production assignment without capturing environment values. Assess generated functions/static artifacts before deciding request-time runtime applicability. Authentication, registration or protected-data verification requires separately approved live-acceptance scope; deployment approval alone grants no user/student operations.

### Proposed abort and rollback procedure

- Failed/skipped build, incorrect SHA/environment or missing Production variables: stop; do not assign/promote the candidate. Preserve the prior production target and report the failure; no repeated builds without approval.
- If the candidate is already assigned and an authentication/data-isolation failure, broken registration/listing or serious deployed regression occurs: stop live acceptance and further data operations; capture only sanitized evidence and request operator-approved rollback immediately.
- Subject to separate approval and actual dashboard capability, restore the production domain to the preserved previous Ready deployment; confirm domain assignment and bounded public smoke behaviour under approved scope. Do not rebuild an old Preview artifact as rollback.
- Restore any temporarily changed build-skip setting within the approved scope and verify it. Hosting rollback does not undo AWS configuration, created data or Cognito operations, and does not mutate Git. Any code remediation/Git operation or additional cloud action needs separate approval.

## Next checkpoints

P5-09.4: operator decision on the exact mechanism and controlled public deployment; P5-09.5: separately approved deployed/live acceptance; P5-09.6: final gate review; P5-09.7: documentation/Git closeout and Phase 5 completion only after required acceptance. No deployment, rollback, new waiver or release approval is granted by this interim record. AWS Free Plan and Vercel Hobby remain unchanged.
