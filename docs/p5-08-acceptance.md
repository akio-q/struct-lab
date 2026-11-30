# P5-08 — End-to-end verification: interim acceptance

**2026-11-30 · P5-08.3i · IN PROGRESS. Production release is NOT AUTHORIZED.**

This checkpoint records two local implementation commits on `dev/andriy`. Neither gate is waived. The [P5-06 qualified manual acceptance](p5-06-acceptance.md) and [P5-07 closeout](p5-07-acceptance.md) remain historical evidence; their limitations still apply.

## CR-1 — accepted for deterministic offline verification only

`473b90fbdd50e4c9297338b9c4711eed7735da9f` — `fix(auth): prevent expired credentials from reviving after clock rollback`

After the runtime had observed access expiry, a backward wall-clock adjustment could make the same credential look locally usable again. Current identity means the revision still belongs to the session; it does not mean the credential is usable. The existing once-per-identity expiry latch now guards lease reads, acquisition and the asynchronous credential return after renewal. The safety window, single-flight renewal and protected-data invalidation epoch remain intact. This was a local usability defect, not a demonstrated backend authorization bypass.

Three deterministic regressions in `auth-runtime.test.ts` failed before the correction and passed afterward: the old lease stays unusable after rollback without a second invalidation; acquisition renews the latched revision once and the replacement can expire independently; a replacement that expired before its waiter resumed cannot be returned as usable.

## A-05 — accepted for offline and guarded synthetic-browser verification only

`cb8d94a3213e9c31bdc8eb47cd0c788b1348a15e` — `fix(students): enforce bounded manual retries and Retry-After backoff`

Only `GET /admin/students` participates. The private transport normalizes an observable retry hint; the controller admits at most three manual retries per failed logical page using 1000/2000/4000 ms bases, integer jitter up to 25%, and the larger of local and server waits. Ordinary incremental Retry preserves the opaque cursor. After final failure or rejected publication on slot three, only explicit first-page Refresh can start a new sequence after the final 8000 ms minimum and any longer server floor. React renders eligibility, not timers or counters. Guarded Chromium scenarios use synthetic services. See [ADR-011](decisions.md#adr-011-bounded-manual-retry-for-protected-student-listing) and the [controller contract](../src/lib/students/README.md) for rejected-page and renewal semantics.

### Review history

The P5-08.3e independent review returned **NO-GO**. These are historical findings; P5-08.3f corrected them and P5-08.3f.1 aligned four browser assertions with the corrected wording.

| Finding     | Initial defect                                                          | Follow-up disposition                                                         |
| ----------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| F1 · HIGH   | A nonretryable final retry unlocked Refresh immediately.                | RESOLVED — final wait starts at settlement.                                   |
| F2 · HIGH   | A rejected ticket or validator exception cleared the charged allowance. | RESOLVED — discard data, retain the charge; use explicit cursorless recovery. |
| F3 · MEDIUM | An early nonretryable result announced exhaustion.                      | RESOLVED — ordinary guidance and explicit Refresh.                            |
| F4 · LOW    | “Short wait” promised an unknown duration.                              | RESOLVED — duration-neutral announcements.                                    |

P5-08.3g follow-up independent review: **GO**. No blocking implementation findings remain for the accepted scope.

### Verification provenance

- **Fresh at the A-05 commit checkpoint (P5-08.3h):** `pnpm lint`, `pnpm typecheck`, `pnpm test` (1295/1295 PASS across 64 files), `pnpm format:check`, `git diff --check` and `git diff --cached --check` all passed.
- **Earlier correction evidence:** focused F1–F4 11/11 PASS; controller 97/97 PASS; component 57/57 PASS; combined focused regressions 425/425 PASS. These selections overlap.
- **Earlier guarded Chromium evidence after wording alignment:** the two previously failing scenarios passed 2/2; admin Playwright passed 30/30; full guarded Chromium passed 95/95. Zero browser retries, skips or failures. During that checkpoint lint encountered a transient `ENOENT` scanning the results directory during concurrent Playwright startup; a sequential lint rerun passed without edits. **Playwright was not rerun at the commit checkpoint.**
- **Coverage boundaries:** the combined `renewed-but-waiting` → `explicit-initial-load-ready` browser scenario remains unexecuted; controller and component evidence was accepted for this scope. Direct publication rejection on retry slot two has no dedicated fixture; it uses the shared count-based implementation with related slot, backoff and exhaustion assertions.

## Outstanding verification and release gates

| Gate                                                                          | Status                                                                                                                                  |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Deployed `Retry-After` emission and browser header exposure                   | NOT VERIFIED. Synthetic fixtures establish neither.                                                                                     |
| Localhost and gateway-error CORS                                              | NOT VERIFIED. A browser network failure is not evidence of an observable HTTP status.                                                   |
| Actual BFCache restoration                                                    | NOT VERIFIED. Simulated lifecycle events are not actual restoration.                                                                    |
| Remaining browser matrix                                                      | OPEN. Guarded Chromium is not cross-browser acceptance.                                                                                 |
| Live `NEW_PASSWORD_REQUIRED`                                                  | NOT VERIFIED; requires separate authorization before any account change.                                                                |
| Updated Node 24 CI; final local production builds and regression verification | Outstanding. Local commit checks are not CI or final build evidence.                                                                    |
| Vercel Ignored Build Step after PR #3                                         | NOT VERIFIED.                                                                                                                           |
| P5-09 deployed release gates                                                  | Separate: deployed Node 24 runtime, approved production HTTPS origin/CORS, device tracking, environment and final release verification. |

P5-06 remains qualified: initial listing and renewal observations do not verify live multi-page pagination or independently captured offline failure traffic. Earlier network-guard, SDK lifecycle/migration and deployment limitations remain as recorded in the linked acceptance records and [deployment guide](deployment.md). AWS remains on the Free Plan. These two scoped acceptances do not complete P5-08 or authorize production release.
