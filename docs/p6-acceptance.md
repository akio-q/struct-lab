# Phase 6 — Final acceptance and closeout

**2026-12-07 · Code Review Remediation, Controlled Deployment and Functional Acceptance**

| Area                             | Disposition                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| Phase 6 implementation           | **COMPLETE** within the approved scope                                              |
| Final offline verification       | **PASS**                                                                            |
| Controlled AWS deployment        | **SUCCESSFUL**                                                                      |
| Public API functional acceptance | **PASS**                                                                            |
| Manual functional acceptance     | **QUALIFIED — operator-reported**                                                   |
| P6-03f independent final review  | **QUALIFIED PASS** — no material implementation defect found in the completed scope |
| P6-03g.1 documentation closeout  | **Complete as a documentation change; pending operator Git acceptance**             |
| Final deployed verification      | **INCOMPLETE**                                                                      |
| Final Production Release         | **NOT AUTHORIZED**                                                                  |

Phase 6 remediated the approved review findings, verified the merged implementations, and applied the minimum changes to the existing manually managed AWS `dev` backend. Vercel Hobby and AWS Free Plan remain the operating model; frontend hosting scopes share one backend environment. This record supersedes pending Phase 6 status notes without changing the scope of the historical [P5-08](p5-08-acceptance.md) and [P5-09](p5-09-acceptance.md) results.

## Implementation baselines and merged work

| Repository                          | Verified implementation baseline on `main` | Merged Phase 6 PRs                                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend `akio-q/struct-lab`        | `21f796663afa43dc76422df4956be74628750b13` | [#8](https://github.com/akio-q/struct-lab/pull/8) visualizers and CI; [#9](https://github.com/akio-q/struct-lab/pull/9) registration; [#10](https://github.com/akio-q/struct-lab/pull/10) environment and session UX |
| Backend `akio-q/struct-lab-backend` | `4260e6d5e4b2749344a83aac0a5f6aa0eaf76ccf` | [#7](https://github.com/akio-q/struct-lab-backend/pull/7) infrastructure reference; [#8](https://github.com/akio-q/struct-lab-backend/pull/8) registration validation                                                |

P6-03f verified the merge ancestry and clean, synchronized implementation baselines. Verification in this record applies to those revisions, not to future documentation PRs or merge revisions.

## Remediation dispositions

| Finding | Final disposition and evidence boundary                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-01    | **Complete for reference, configuration, and tested HTTP responses.** The CDK reference (`4e6e9c5`) and observed API configuration agree. Browser-enforced CORS and untested gateway errors remain separate. |
| R-02    | **Deployed and verified.** `POST /students` has rate **5 requests/sec**, burst **10**; default **10/20** remains. No saturation test.                                                                        |
| R-03    | **Complete.** Queue and Deque distinguish conceptual complexity from immutable engine copying costs (`8db0625`).                                                                                             |
| R-04    | **Complete.** Linked List traversal distinguishes healthy termination from broken or cyclic paths (`9870c6f`).                                                                                               |
| R-05    | **Complete.** Invalid list mutations are rejected; deliberate integrity demonstrations remain separate (`9870c6f`, `61ee098`).                                                                               |
| R-06    | **Complete.** Trace boundaries and stale/duplicate dispatch guards prevent lost operations (`61ee098`).                                                                                                      |
| R-07    | **Complete.** Trace reset returns to the initial frame and stops playback (`61ee098`).                                                                                                                       |
| R-08    | **Accepted limitation.** Local, Preview, and Production hosting scopes do not isolate backend data or identity from the shared AWS environment.                                                              |
| R-09    | **Outside scope.** Remote token revocation is optional; immediate local logout remains the accepted model.                                                                                                   |
| R-10    | **Deferred.** Teacher MFA was not changed.                                                                                                                                                                   |
| R-11    | **Implemented in both repositories and deployed.** Frontend `9c4d111` and backend `227acb1`; all four live rejection cases passed. Successful registration is operator-reported.                             |
| R-12    | **Implementation complete; qualified live acceptance.** `42f1c2c` clarifies session expiry and renewal presentation. Natural expiry and recovery are operator-reported.                                      |
| R-13    | **Original finding not reproduced.** Existing `Retry-After` handling was preserved; this does not close the live A-05 evidence requirements.                                                                 |
| R-14    | **Complete.** Linked List insert/remove requires a valid explicit target; retired selections are cleared.                                                                                                    |
| R-15    | **Complete at the supplied evidence level.** The required Chromium Quality gate is merged and PR/post-merge success was reported.                                                                            |

Historical **OBS-01** remains unconfirmed. The separately captured intermittent registration test failure was corrected by `234d274` (synchronize the `beforeunload` assertion with React effects) and independently reviewed. Its correction does not identify OBS-01.

## Final offline verification

| P6-03b standard suite            | Result                                                |
| -------------------------------- | ----------------------------------------------------- |
| Backend Vitest                   | **355/355** across **12 files**                       |
| Frontend Vitest unit/integration | **1,583/1,583** across **67 files**                   |
| Standard guarded Chromium E2E    | **100/100**, zero failures, skips, flakes, or retries |
| Total standard automated results | **2,038**                                             |

Strict pnpm dependency verification passed. All applicable lint, typecheck, formatting, production build, and Git whitespace checks passed. The retained P6-03b execution record, Vitest file verification, and standard Playwright results support these counts; not every standard command transcript was retained separately.

P6-03e.4 added **one temporary guarded Chromium scenario**, **1 passed, exit `0`**, zero failures, skips, flakes, or retries. It ran with strict dependency verification and did not change the tracked tests or retained standard reports. The **combined recorded total is 2,039** (2,038 standard plus one temporary result), not the size of the committed suite.

The standard package smoke and four supplemental packaged Unicode checks passed on local **Node.js 24.13.1** against **Node 22-targeted** bundles. This was not local Node 22 execution evidence. P6-03e.1 later exercised four rejection paths on the deployed Node 22 function.

## Controlled AWS deployment and rollback readiness

The retained P6-03c inventory and P6-03d receipts establish exactly **two authorized successful AWS mutations on 2026-12-07**:

1. **R-11 — code-only update of `structlab-dev-create-student`.** The approved ZIP from backend `4260e6d5e4b2749344a83aac0a5f6aa0eaf76ccf` was deployed to `$LATEST`. The settled revision was `38584b4b-586f-4b5c-b572-1743a4c21fa8`, **Active / Successful**. Existing `nodejs22.x` settings, permissions, and API bindings were preserved. Health and list-students code remained unchanged.
2. **R-02 — registration throttle override.** On HTTP API `tstq9li2el`, stage `$default`, the previously empty route-settings map gained only `POST /students` at **5/10**. Default **10/20**, automatic deployment, deployment `fzt1oe` (`DEPLOYED`), authorization, and integration bindings were preserved. CORS already matched the approved reference; no CORS mutation was required. Throttling is best-effort; it does not guarantee per-IP limits, concurrency isolation, or a hard spending cap. No live load or saturation test was performed.

| ZIP                               |   Bytes | SHA-256 (hex)                                                      | AWS `CodeSha256` (base64)                      |
| --------------------------------- | ------: | ------------------------------------------------------------------ | ---------------------------------------------- |
| P6-03b create-student candidate   | 160,378 | `2886d47d6555abb9fc72078197e5b348a0142a55a39447b7ed53ebe2665a1ef6` | `KIbUfWVVq7n8cgeBl+WzSKAUKlWjlEe37VPr4mZaHvY=` |
| P6-03c actual pre-update live ZIP | 160,079 | `d4f44cd67559fe50982f952800e378cc20e771c3d1bb1c7f1aca751c95c7e62c` | `1PRM1nVZ/lCYL5UoAON4zCDnccPRuxx/Gsp1HJXH5iw=` |

P6-03f rehashed both retained ZIPs. The rollback paths are a revision-guarded code-only restore from the actual live ZIP and removal of only the registration override to restore the empty route map. Both require separate operator approval; neither was executed. See the [backend runbook](https://github.com/akio-q/struct-lab-backend/blob/main/docs/manual-deployment.md#phase-6-deployment-and-rollback). Configuration and code rollback cannot reverse a successful database write.

The retained P6-03d.3 inventory found no unexplained material configuration drift in adjacent Lambda functions, DynamoDB, Cognito, or IAM. At that **2026-12-07** checkpoint, AWS reported an active Free Plan with **USD 159.999808** in remaining credits and **USD 0.00** actual spend against the **USD 1.00/month** budget. These are historical observations, not a current cloud recheck or guarantee of future cost.

## Live functional acceptance

**P6-03e.1 — public API PASS.** The retained ledger records **13/13 sequential requests**, zero automatic retries or redirects:

- Two health `200` responses with the documented JSON, `Cache-Control: no-store`, and exact matching allow-origin.
- Four allowed `204` preflights, and one denied-origin preflight without an allow-origin header.
- Two anonymous protected-listing `401` responses without records, with matching CORS headers.
- Four registration `400` responses with matching CORS headers and the exact JSON `error` strings:
  - `fullName contains unsupported characters`
  - `fullName must contain visible characters`
  - `group contains unsupported characters`
  - `group must contain visible characters`

The approved origins were `http://localhost:3000` and `https://struct-lab-playground.vercel.app`. The invalid requests used synthetic U+202E or U+200D-only inputs. The live responses establish deployed rejection behavior. The offline packaged-handler and injected-repository tests establish rejection before persistence; no live database inspection established zero persistence. Raw HTTP responses do not establish browser-enforced CORS. No `Retry-After`, gateway `429`, or gateway `5xx` response was observed.

**P6-03e.3 — qualified operator-reported acceptance.** The operator reported all **13 manual functional checks** passed, including playground operations, registration form/client validation, teacher login, protected listing and pagination, logout, and reload. The operator separately confirmed successful Unicode registration and natural session expiry/recovery. No individual receipt, record ID, exact record count, or per-request trace was independently retained for those manual outcomes.

## Remote CI and Vercel evidence

**P6-03e.2 — supplied conversation evidence.** Frontend CI runs **#17–#22** succeeded, including PR #10 Quality gate **#21** and post-merge **#22** for implementation revision `21f7966`. The supplied Vitest result was **1,583/1,583** across **67 files**, and the required install, lint, typecheck, test, formatting, production build, Chromium installation and Playwright E2E steps succeeded. The [tracked workflow](../.github/workflows/ci.yml) specifies frozen dependency installation and Chromium with `--fail-on-flaky-tests`. The exact executed install command and remote Chromium count were not visible in the collapsed logs. P6-03f did not independently inspect the supplied screenshots or contact CI.

The operator reported Vercel Production operational. The exact serving deployment ID, full source SHA, build-time Node.js version, and deployment-specific public integration inlining remain unverified. The [historical P5-09 deployment](p5-09-acceptance.md#evidence-provenance-and-deployed-revision) is retained as historical evidence only. A documentation-only frontend merge may trigger Vercel; record any resulting deployment identity and CI status separately when available. Future documentation merge revisions have not been built, tested, or deployed by this checkpoint.

## CR-1 and A-05 release gates

**CR-1 — mandatory correction and deterministic offline verification met.** [P5-06](p5-06-acceptance.md#qualifications-and-outstanding-verification) requires an observed-expired credential to remain unusable after clock rollback and deterministic verification of lease, renewal, revision and invalidation behavior. The retained strict run corroborates [P5-08](p5-08-acceptance.md#cr-1--accepted-for-deterministic-offline-verification-only): an old lease stays unusable after rollback, no duplicate invalidation occurs, a replacement has independent revision and expiry, and an expired replacement is not returned to a pending caller. **Deployed clock rollback is unverified** as a documented evidence limitation. Natural expiry and recovery do not prove rollback behavior. **CR-1 is not waived.**

**A-05 — offline and guarded Chromium verification passed.** [ADR-011](decisions.md#adr-011-bounded-manual-retry-for-protected-student-listing) limits the protected listing to three manual retry slots, local bases of `1000/2000/4000 ms` plus `0–25%` integer jitter, and the greater of the local delay and observable server floor. Incremental Retry retains the cursor. Exhaustion requires explicit cursorless Refresh after at least `8000 ms` and any longer server floor. Same-owner renewable expiry retains the remaining server wait; eligibility does not trigger a request. First-401 renewal and replay are independently bounded, and registration remains single-shot.

The P6-03e.4 controlled-clock timeline closes the combined synthetic browser gap:

| Controlled time                    | Observed result                                                                                      | Cumulative listing GETs |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------: |
| `100000 ms`                        | Incremental request returned mocked `503` with `Retry-After: 120` seconds                            |                       2 |
| `180000 ms`                        | Expiry retired rows, count and pagination; explicit renewal completed with loading still unavailable |                       2 |
| `219999 ms`                        | Retained wait still prevented loading                                                                |                       2 |
| `220000 ms`                        | Server floor ended; **Load Students** became available without an automatic GET                      |                       2 |
| `220000 ms`, after explicit action | **Load Students** issued one cursorless page-one GET and rendered new synthetic data                 |                       3 |

The [mandatory live A-05 evidence](p5-09-acceptance.md#mandatory-release-checklist) remains **NOT VERIFIED**: actual deployed `Retry-After` emission, browser readability of a present live header, and CORS on true gateway-generated `429` and `5xx` responses. Respect the header **when present**; the contract does not require every error to emit it. Exposure configuration and the observed `401` do not establish these paths. No forced gateway failure or load test is proposed. **A-05 is not waived.**

## Independent review and remaining decisions

P6-03f returned **QUALIFIED PASS**, with no material implementation defect found. It corroborated the Git ancestry, archived test evidence, ZIP fingerprints, operation receipts, scope of public API acceptance, and the supplemental timeline. It did not reverify current cloud state or independently instrument the operator’s manual flows.

The approved implementation and controlled AWS work are complete. R-08 remains accepted, R-09 optional and out of scope, R-10 deferred, and OBS-01 unconfirmed. The remaining work is operator Git acceptance of this documentation, mandatory live A-05 evidence, current Vercel Production provenance including direct build-time Node and inlining evidence, and final deployed verification. Earlier evidence boundaries remain in [P5-09](p5-09-acceptance.md#scoped-acceptance-and-residual-verification-limits). No deployment, rollback, test rerun, or release approval is implied by documentation closeout.

**Final deployed verification: INCOMPLETE. Final Production Release: NOT AUTHORIZED.**
