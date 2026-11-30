# P5-08 — End-to-end verification: interim acceptance

**2026-11-30 · P5-08.4b · IN PROGRESS. Production release is NOT AUTHORIZED.**

This checkpoint records the scoped CR-1/A-05 acceptance, the P5-08.4b cross-browser verification and local
production smoke, the W-03 deferral, and the remaining P5-08/P5-09 gates. P5-08.4b is **complete with
QUALIFIED acceptance**; P5-08 itself remains **IN PROGRESS**, and P5-08.5 (localhost/gateway-error CORS) is
next. Neither CR-1 nor A-05 is waived. The [P5-06 qualified manual acceptance](p5-06-acceptance.md) and
[P5-07 closeout](p5-07-acceptance.md) remain historical evidence; their limitations still apply.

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

## P5-08.4b — cross-browser verification and local production smoke

**Status:** COMPLETE WITH QUALIFIED ACCEPTANCE (2026-11-30). The operator approved a reduced risk-based
browser matrix and deferred further W-03 investigation for this milestone. Changes are **uncommitted working-tree
changes on `dev/valentyn` at `8d9f90427c9a1c716b553ad4715c44d58e35d2dd`**; they are not a release snapshot.

### Reduced risk-based browser matrix

Full parity is not claimed. Chromium keeps the complete guarded development suite and the actual-BFCache
diagnostic. Firefox and WebKit receive targeted, risk-selected coverage of the highest-risk journeys:
authentication, neutral document/RSC rendering, protected-listing suppression and recovery, registration, and
missing-configuration behaviour — in both development and isolated production builds.

| Browser  | Engine                       | Development coverage                                                                                                                 | Production smoke      |
| -------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| Chromium | Playwright 1.64.1 Chromium   | Full guarded suite (95/95 historical), admin suite (30/30 historical), 6/6 actual-BFCache scenarios (accepted, not re-executed here) | Not run in P5-08.4b   |
| Firefox  | Revision 1555, version 157.0 | Initial smoke 15/15; post-fix targeted 2/2                                                                                           | 7/7                   |
| WebKit   | Revision 2370, version 27.2  | Initial smoke 13/15; post-fix targeted 1/2 (partial — see W-03)                                                                      | 7/7 + independent 1/1 |

Both engines' launch probes passed. Layout, mobile, keyboard, motion and BFCache acceptance remain
Chromium-only and are not generalized to Firefox or WebKit.

### W-01 — registration pre-hydration input loss (corrected)

The registration form accepted DOM input before React attached its handlers; the first controlled update
then overwrote that text with the still-empty state, losing real user input. The correction gates the two
fields and the submit button on a `useSyncExternalStore` hydration flag with an explicit `false` server
snapshot, so server-rendered HTML stays inert until hydration completes. The flag changes rendering only:
validation rules, trimming, payload shape, single-shot submission, acknowledgement and receipt behaviour are
unchanged.

- Unit regression renders server HTML, asserts disabled fields/submission, hydrates, then asserts enabled
  input and the trimmed single request.
- Targeted development verification passed in Chromium (2/2), Firefox (2/2) and WebKit (1/2 — the
  registration scenario passed; the separate full 403 scenario failed later at re-sign-in, recorded as W-03).
- Configured production smoke passed in Firefox and WebKit with the receipt, trimmed payload
  `{ fullName: "Ada Lovelace", group: "CS-101" }`, empty reset form, focus return and zero hydration errors.
- Limitation: the millisecond-scale pre-hydration timing probe was not re-instrumented in production; the
  production evidence is the authorized user journey plus the unit-level SSR gate.

### W-02 — Access Denied focus recovery (corrected)

The focus-recovery effect only recognised focus on the document body or inside the listing panel. After a
click, focus could sit on an enclosing `<main>`, so the Access Denied heading was never focused. The
correction also treats an ancestor that encloses the panel as lost focus, while ignoring unrelated controls.

- Unit regressions cover recovery from the enclosing `<main>` and non-interference with an unrelated button.
- Development and production assertions for Access Denied focus, protected-record suppression, count and
  pagination suppression pass in Firefox and WebKit.
- No other focus, suppression or lifecycle behaviour was changed.

### W-03 — sensitive-form input clearing on re-login (OPEN, deferred)

**Status:** OPEN. Further investigation is deferred by operator decision for this milestone. No application
change was made in P5-08.4b.4, and `useSensitiveForm`, Strict Mode and credential cleanup are untouched.

After a 403 sign-out and client navigation to the login route, the second sign-in's email input was cleared
before submission in development WebKit. Diagnostics implicated the sensitive-form cleanup during the
`authenticated → unauthenticated` transition, with duplicate development renders consistent with React Strict
Mode; no single exclusive root cause was established. The failure was reproduced four additional times with
the original evidence retained. The complete WebKit **development** scenario therefore did **not** pass and
must not be reported as passing.

Production evidence: the full client-navigation re-sign-in journey (sign-out → `Teacher Sign-In` link →
fill → submit → `Signed In` → replacement page one) passed twice independently in WebKit and once in Firefox
against isolated `next start` builds. This does **not** establish that the race is fixed, that Strict Mode is
the exclusive cause, that production is immune, or that the development test passed.

**Residual risk:** a development-only or timing-sensitive input-loss path may still exist; production passed
only the exercised journey, not an exhaustive timing space.

**Follow-up action:** retain the open finding, keep the failing development evidence, and revisit when
authentication lifecycle work resumes or when production/WebKit evidence becomes available.

**Reopen if:** the issue reproduces in production, in deployed Safari/WebKit, or after materially related
authentication lifecycle changes. CR-1, A-05 and all other release gates remain unwaived.

### Verified coverage — historical and newly executed

Historical results are recorded here but were **not** re-executed in this checkpoint. Newly executed results
are the P5-08.4b targeted work only.

| Evidence                                    | Result                                                           | Provenance                                            |
| ------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- |
| Unit suite                                  | 1295/1295 PASS, 64 files                                         | Historical (P5-08.3h)                                 |
| Guarded Chromium development E2E            | 95/95 PASS                                                       | Historical                                            |
| Admin Chromium E2E                          | 30/30 PASS                                                       | Historical                                            |
| Actual Chromium BFCache scenarios           | 6/6 accepted; independent review GO                              | Historical, operator-provided; see BFCache section    |
| Focused unit regressions (W-01/W-02)        | 81/81 PASS                                                       | Executed for W-01/W-02                                |
| Initial development smoke                   | Firefox 15/15; WebKit 13/15 (2 failures)                         | Executed — pre-correction                             |
| Post-fix targeted development               | Chromium 2/2; Firefox 2/2; WebKit 1/2                            | Executed — WebKit partial, W-03                       |
| Configured isolated production build        | PASS, `BUILD_ID` `97W-fyJtuJhog8fVbrFtN`                         | Executed                                              |
| No-env isolated production build            | PASS, `BUILD_ID` `HEweVL02KaKPZhH2pohRl`                         | Executed                                              |
| Source manifest equality                    | 227/227 files identical                                          | Executed                                              |
| Production smoke                            | Firefox 7/7; WebKit 7/7; independent WebKit W-03 1/1 — **15/15** | Executed                                              |
| Production failures/skips/retries           | 0 / 0 / 0                                                        | Executed                                              |
| Lint, typecheck, format, `git diff --check` | PASS                                                             | Executed at P5-08.4b.3 and repeated for documentation |

### Local production build provenance

Both variants were built from the current working tree (including the W-01/W-02 corrections), not from a
HEAD-only snapshot, using an in-repository isolated-copy layout with a shared `node_modules` junction, all
`.env*` files excluded, previous build outputs excluded, no dependency installs and no lockfile changes.
Next telemetry was disabled and the existing server AWS-denying preload was preserved.

- Configured values, synthetic only: `NEXT_PUBLIC_API_BASE_URL=http://localhost:3100`,
  `NEXT_PUBLIC_COGNITO_REGION=eu-north-1`, `NEXT_PUBLIC_COGNITO_USER_POOL_ID=eu-north-1_TEST123`,
  `NEXT_PUBLIC_COGNITO_CLIENT_ID=syntheticClient123`.
- No-env build: all four variables absent, verified by pre-build presence checks.
- Build-time inlining distinguishes the artifacts: `localhost:3100` appears in 3 configured client chunks and
  0 no-env chunks. Both builds produced BUILD_ID, route, app-paths and prerender manifests, and both IDs were
  re-checked unchanged after the smoke runs.

### Network assurance limitations

All browser tests use synthetic Cognito/API mocks and the guarded fixtures; the server preload denies AWS
hosts for the tested transports. This is a targeted denylist and default-deny browser guard, **not** a
universal egress sandbox or proof of network isolation. No live AWS, API, credential or student data was used.

### Actual BFCache

Actual Chromium BFCache restoration now has accepted evidence for **six executed local synthetic scenarios**:
authenticated restoration, sensitive-input restoration, pending obsolete authentication across real document
history, loaded protected listing restoration, pending listing operation restoration, and active retry-wait
retirement. An independent BFCache review returned **GO** for that scope.

The original JSON evidence was produced by Andrii and is **not available on this workstation**; it was not
re-verified locally and no independent verification of the unavailable artifact is claimed. The diagnostic
remains `tests/e2e/auth.bfcache.ts` under `playwright.bfcache.config.ts`, where a case without an observed
`pageshow.persisted === true` is skipped as NOT VERIFIED.

This acceptance is **Chromium-only**: it does not extend to Firefox, WebKit, deployed browsers, real devices,
or simulated lifecycle events.

### Reproducible commands

```powershell
# Development compatibility smoke (Chromium full suite remains default)
pnpm exec playwright test -c playwright.compatibility.config.ts --project=firefox
pnpm exec playwright test -c playwright.compatibility.config.ts --project=webkit

# Isolated production smoke (requires the two isolated build directories)
$env:STRUCTLAB_TEST_BUILD_DIR="<absolute configured build directory>"
$env:STRUCTLAB_NOENV_BUILD_DIR="<absolute no-env build directory>"
pnpm exec playwright test -c playwright.production.compatibility.config.ts --project=firefox
pnpm exec playwright test -c playwright.production.compatibility.config.ts --project=webkit

# Actual-BFCache diagnostic (isolated configured build, Chromium only)
pnpm exec playwright test -c playwright.bfcache.config.ts
```

Both compatibility configurations are opt-in files; the default `playwright test` run continues to use
`playwright.config.ts` (Chromium, 95 tests, production specs ignored).

### Evidence locations and retention

- External working copy: `%LOCALAPPDATA%\Temp\opencode\p5084b3-verification-20261130\` — JSON reports, run
  and build logs, provenance, artifact hashes and collection listing.
- Sanitized in-repository copy: `test-results/p5084b3-verification-20261130/` with `MANIFEST.sha256`. The
  destination is ignored by Git; `test-results/` is disposable and may be cleared by a future Playwright run,
  so it is not durable retention.
- Original development evidence: `test-results/p5084b-webkit-dev/`, `test-results/p5084b-firefox-dev/`,
  `test-results/p5084b-investigation-observe/` and `test-results/p5084b2-*`; preserved, not overwritten.
- The BFCache JSON is not on this workstation; the six-scenario result is recorded from accepted operator
  evidence only.
- No credentials, real student data, `.env*` files or machine-specific secrets are stored in the repository
  copy.

### Remaining unverified browser coverage

Firefox/WebKit mobile, keyboard, motion and layout parity; Firefox/WebKit BFCache; deployed-browser and
real-device behaviour; live CORS with deployed origins and gateway errors; deployed `Retry-After` emission
and browser header exposure; live `NEW_PASSWORD_REQUIRED`; the combined renewal-to-initial-load browser
scenario; and exhaustive authentication timing, including W-03 in production beyond the exercised journey.

## Outstanding verification and release gates

| Gate                                                                          | Status                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployed `Retry-After` emission and browser header exposure                   | NOT VERIFIED. Synthetic fixtures establish neither.                                                                                                                                                            |
| Localhost and gateway-error CORS                                              | NOT VERIFIED. Next: P5-08.5. A browser network failure is not evidence of an observable HTTP status.                                                                                                           |
| Actual BFCache restoration                                                    | ACCEPTED FOR CHROMIUM LOCAL SYNTHETIC SCENARIOS ONLY (6/6, independent review GO). Firefox, WebKit, deployed browsers and real devices are NOT VERIFIED; the original JSON is unavailable on this workstation. |
| Remaining browser matrix                                                      | QUALIFIED. Targeted Firefox/WebKit development and production smoke accepted; no full parity, mobile, motion or BFCache claim.                                                                                 |
| Live `NEW_PASSWORD_REQUIRED`                                                  | NOT VERIFIED; requires separate authorization before any account change.                                                                                                                                       |
| Updated Node 24 CI; final local production builds and regression verification | Outstanding. The P5-08.4b isolated builds and local checks are not CI evidence.                                                                                                                                |
| Vercel Ignored Build Step after PR #3                                         | NOT VERIFIED.                                                                                                                                                                                                  |
| P5-09 deployed release gates                                                  | Separate: deployed Node 24 runtime, approved production HTTPS origin/CORS, device tracking, environment and final release verification.                                                                        |

P5-06 remains qualified: initial listing and renewal observations do not verify live multi-page pagination or independently captured offline failure traffic. Earlier network-guard, SDK lifecycle/migration and deployment limitations remain as recorded in the linked acceptance records and [deployment guide](deployment.md). AWS remains on the Free Plan. These scoped acceptances do not complete P5-08 or authorize production release.
