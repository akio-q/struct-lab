# P5-06 Protected Student Listing Acceptance

**Checkpoint:** P5-06.7 — 2026-11-29

**Status:** P5-06 — IMPLEMENTATION COMPLETE WITH QUALIFIED MANUAL ACCEPTANCE AND OUTSTANDING VERIFICATION.

**Next development stage:** P5-07 — Navigation and security hardening.

This is the authoritative P5-06 closeout and handoff. It records prior implementation and
independent review, plus operator-reported manual acceptance on 2026-11-29. It does not
authorize production release, deployment, AWS changes, or completion of the release gates below.
This documentation checkpoint performs no new test-suite, build or live-service execution.

## Baseline and implementation

- Frontend: `struct-lab`, `dev/valentyn`, HEAD and local `origin/dev/valentyn` at
  `002f5bc067a153b575cb5481bb1af36d916f627c`; local `origin/main` at
  `52917a3eb1aca6a6498b0bdaa1a5e348a2278633`, ancestor, 20 ahead / 0 behind.
  The working tree was clean before this documentation change. The operator also reported
  that the actual remote matched; this closeout did not query the remote.
- Local tools: Node.js 24.18.0 and pnpm 11.14.0. The pinned backend contract remains
  `ede047e8d2a2f188e5057e62ac0620dfb29c34b9`; no backend code or infrastructure
  was changed here.
- P5-06.1–P5-06.4 implemented protected navigation/API classification, the browser-only
  authenticated student-listing adapter, session-scoped pagination controller and hook,
  and the neutral `/admin/students` server shell with its hydrated UI. The backend alone
  authorizes protected access; `teacherHint` is not an authorization decision. The
  generic API transport and public registration behavior are unchanged.
- P5-06.5c corrected the A-01 recovery-failure and A-09 renewable-expiry ordering
  boundaries and completed A-02/A-03/A-04/A-08 test hardening. See the dated
  [F1](p5-06-5c-f1.md), [F2](p5-06-5c-f2.md) and [hardening](p5-06-5c-hardening.md)
  records; their checkpoint-specific pending statements remain historical.

## Prior offline and independent-review evidence

These are **historical implementation-agent executions**, not new P5-06.7 runs or
independent executions: focused A-01/A-09 tests 61/61; full Vitest 1,222/1,222
across 64 files; development Playwright 90/90; production smoke 8/8; lint,
typecheck and formatting passed; root, isolated configured and isolated no-env
builds passed with native exit 0. Exact artifacts, limitations and failed-run
ledgers are in the linked checkpoint records. The P5-06.5d independent read-only
source review returned **PASS WITH LIMITATIONS — READY FOR OPERATOR-AUTHORIZED MANUAL
LIVE ACCEPTANCE**. It did not rerun tests or builds, make live calls, prove actual
BFCache restoration, or close CR-1. These results are not fresh P5-06.7 evidence.

## Manual live acceptance — operator report, 2026-11-29

The operator used a local frontend development server connected to the existing AWS
development backend. These are operator observations and screenshots, **not** an
independent agent-run live verification. No credentials, tokens, account identifiers,
student identifiers, request bodies or sensitive screenshots are retained in this record.

| Scenario                                 | Operator-reported outcome and limit                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git baseline and local environment       | PASS.                                                                                                                                                                        |
| Frontend startup                         | PASS.                                                                                                                                                                        |
| Signed-out student page                  | PASS.                                                                                                                                                                        |
| Teacher sign-in                          | PASS.                                                                                                                                                                        |
| Initial protected student listing        | PASS — three existing synthetic records displayed. This is observed listing behavior, not an independently captured authorization response.                                  |
| Manual Refresh                           | PASS — no visible duplicates or errors.                                                                                                                                      |
| Pagination                               | PARTIAL — final-page behavior confirmed; multiple-page navigation NOT VERIFIED because only three records were available.                                                    |
| Browser reload                           | PASS — signed-out interface restored.                                                                                                                                        |
| Natural session expiration               | PASS — observed after approximately 15 minutes.                                                                                                                              |
| Manual session renewal                   | PASS — listing restored without another sign-in. This is observed end-to-end renewal behavior; token exchange and any first-401 replay were not independently captured here. |
| Offline renewal                          | Expected recoverable UI state observed. The failed offline network request was NOT independently captured.                                                                   |
| Connectivity restored and explicit retry | PASS — listing restored without another sign-in.                                                                                                                             |
| Sign Out                                 | PASS — signed-out interface restored; local logout is not remote token revocation.                                                                                           |
| Final Git verification                   | PASS, as reported by the operator.                                                                                                                                           |

The operator inspected Cognito configuration without modifying it: access-token
lifetime **15 minutes**, ID-token lifetime **60 minutes**, refresh-token lifetime
**7 days**. This is dated operator-reported console evidence, not a new agent AWS
inspection or proof that configuration cannot drift. No new student records were
created. No new automated test suite or production build was run during the manual
acceptance session. A single final page cannot establish multi-page live cursor
forwarding; the existing synthetic pagination assertions remain separate evidence.

## Qualifications and outstanding verification

- **CR-1 — APPROVED DEFERRAL TO P5-08; MANDATORY PRODUCTION RELEASE GATE.** The
  independent review found that after local credential expiry has been observed,
  a backward wall-clock adjustment can make the same credential appear usable
  again at the internal client capability layer. The shipped listing UI is gated
  to explicit renewal; server token-expiry validation remains authoritative.
  No backend authorization issue or protected-data republication was established.
  The source-level gap is **not corrected** at this baseline. Before release,
  correct persistent expiry usability and verify old leases, normal renewal,
  revision replacement and epoch stability with deterministic offline tests.
  The operator expressly approved moving this correction to P5-08; this is not
  a permanent waiver or evidence that the defect has been fixed.
- **A-05 — APPROVED DEFERRAL — P5-08.** Manual retry is unchanged. No
  `Retry-After` handling or enforced backoff is implemented; do not claim full
  backend retry-policy compliance. This remains a production release gate.
- Multiple-page live pagination and independently captured offline failure
  traffic remain unverified. Operator-visible recovery does not prove the
  transport status of the offline request. Live nonteacher/ID-token/first-401
  outcomes were not independently demonstrated by this manual record; keep the
  backend authorization contract and synthetic assertions distinct from live
  evidence.
- A-02 trace capture is disabled in the three Playwright configurations; this
  does not sanitize historical artifacts. A-03 production body/privacy checks
  are scoped to observed response classes, with `apiResponses` not asserted
  and a possible collector-settlement race. A-04's historical timeout was not
  conclusively root-caused. A-06 preserves historical native isolated-build
  exit evidence only. A-07 loopback redirect equivalence is limited to its
  tested scenario; the guards are not universal egress sandboxes. Activity A/B
  test ordinary SPA route history/effect cleanup, **not** actual BFCache,
  physical zeroization or hidden-DOM erasure. These are evidence boundaries,
  not claims of newly confirmed vulnerabilities.

## Mandatory release gates and handoff

- **P5-07 (next):** reassess/address the minimatch advisory and the array
  reduced-motion hydration warning. This closeout does not start P5-07.
- **P5-08:** correct and verify CR-1; complete A-05 retry-policy work; verify
  actual BFCache restoration (mandatory, NOT VERIFIED); live
  `NEW_PASSWORD_REQUIRED` (any account change requires separate operator
  approval); remaining browser checks and localhost/gateway error CORS.
- **P5-09:** obtain approval for production HTTPS origin/CORS and verify gateway
  error behavior; confirm actual Vercel Node 24 runtime and deployed Cognito
  device tracking remains disabled; complete environment setup and release
  verification. Updated Node 24 GitHub Actions execution remains unverified.
- **SDK lifecycle:** `amazon-cognito-identity-js@6.3.22` support ends
  2027-03-01. If operation continues, target migration by 2027-02-15; ownership
  remains unassigned. The approved SDK-internal retry and local-logout limits
  remain in force. AWS remains on the Free Plan; no production release is
  authorized by qualified P5-06 acceptance.

The [P5-05 acceptance record](p5-05-acceptance.md) remains the authoritative
historical authentication checkpoint. Its dated P5-06 pending statements are
superseded only for the P5-06 implementation/manual scenarios recorded here;
its other decisions, limitations and release gates remain in force.
