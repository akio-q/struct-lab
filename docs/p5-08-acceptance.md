# P5-08 — End-to-end verification: acceptance record

**2026-11-30 · P5-08.8 post-merge closeout · COMPLETE WITH QUALIFIED ACCEPTANCE. P5-09 IN PROGRESS. Production
release is NOT AUTHORIZED.**

This record covers the scoped CR-1/A-05 acceptance, the P5-08.4b cross-browser verification and local
production smoke, the P5-08.5 localhost CORS verification, the P5-08.6 live `NEW_PASSWORD_REQUIRED` manual
acceptance, the P5-08.7 final regression run and its P5-08.7.1 navigation-test hardening, the P5-08.8
documentation closeout and PR preparation, and the post-merge closeout. P5-08.4b is **complete with QUALIFIED
acceptance**; P5-08.5 is **complete with QUALIFIED acceptance** of its explicitly verified localhost scope only;
P5-08.6 is **complete with QUALIFIED manual acceptance** of the operator-executed scope only; P5-08.7 is
**COMPLETE** after P5-08.7.1 hardened the one navigation-timing test and the full development E2E then passed
95/95. The local P5-08 implementation and regression work (P5-08.1–P5-08.7.1) is **complete**, and the P5-08.8
post-merge closeout gates are **SATISFIED** on the operator-supplied evidence (PR #4 merged; actual Node 24
GitHub Actions run; Vercel Ignored Build Step cancellation), so **P5-08 is COMPLETE WITH QUALIFIED ACCEPTANCE**.
P5-09 (frontend deployment) is **IN PROGRESS**; the deployed runtime and remaining release gates are recorded
below. Neither CR-1 nor A-05 is waived. The [P5-06 qualified manual acceptance](p5-06-acceptance.md) and [P5-07
closeout](p5-07-acceptance.md) remain historical evidence; their limitations still apply.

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
real-device behaviour; deployed-origin, true gateway 5xx/429 CORS; deployed `Retry-After` emission and
browser header exposure; the unverified parts of the live challenge (operation sequence, pending-field
clearing, focus, live Cancel and console); the combined renewal-to-initial-load browser scenario; and
exhaustive authentication timing, including W-03 in production beyond the exercised journey.

## P5-08.5 — localhost and gateway-error CORS verification

**Status:** COMPLETE WITH QUALIFIED ACCEPTANCE (2026-11-30) for the explicitly verified localhost scope only.

Executed against the documented development API
(`https://tstq9li2el.execute-api.eu-north-1.amazonaws.com`), whose identity was confirmed by `GET /health`
returning `200` `{"status":"ok","service":"struct-lab-backend"}`. Seven bounded, single-attempt HTTP probes
(OPTIONS and safe GET only, `--max-time 10`, no retries) were followed by three Chromium browser fetches on
the exact documented origin. No registration POST, no Authorization credential, no protected student data
retrieval, no throttling and no live authentication occurred.

| Scenario                                            | Result                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Documented localhost origin `http://localhost:3000` | PASS — ACAO granted on preflight, actual and 401                                                |
| GET preflight                                       | PASS — 204, `allow-methods: GET,POST`, `allow-headers: authorization,content-type`, max-age 300 |
| POST `/students` preflight (Content-Type)           | PASS — same grant                                                                               |
| GET `/admin/students` preflight (Authorization)     | PASS — same grant                                                                               |
| Public `GET /health`                                | PASS — 200, browser-readable (`type=cors`)                                                      |
| Unauthenticated gateway/authorizer 401              | PASS — 401 `{"message":"Unauthorized"}`, `WWW-Authenticate: Bearer`, browser-readable           |
| Non-allowed origin `http://localhost:3999`          | PASS — no ACAO on preflight or actual; browser rejected the fetch                               |

Preserved open requirements:

- True gateway 5xx / 429 CORS: **NOT VERIFIED** (not deliberately generated).
- Deployed `Retry-After` emission: **NOT VERIFIED**.
- Actual cross-origin browser exposure of `Retry-After`: **NOT VERIFIED**.
- `Access-Control-Expose-Headers` was absent on all observed responses.
- `Vary: Origin` was absent on all observed responses.
- The deployed frontend origin is not approved and belongs to P5-09.

Absence of `Access-Control-Expose-Headers` is an observation from these responses, not proof that every
deployed response path could never emit `Retry-After`. Before release, the backend/API Gateway CORS and
response-header-exposure configuration must be reviewed and the deployed `Retry-After` path independently
verified. A-05 remains unwaived; its acceptance stays limited to offline and guarded synthetic-browser scope.

Evidence: `build/evidence/p5085-cors-verification-20261130/` (gitignored). The completed probes are not
re-executed by later documentation checkpoints.

## P5-08.7 — final regression verification

**Status:** **COMPLETE (2026-11-30)** — the initial full development E2E run was 94/95, then P5-08.7.1
established the root cause and applied the smallest synchronization correction to the one affected test. No
application or dependency change was made. Three independent targeted runs passed, and the full development
E2E then passed **95/95**. The original failed execution is preserved below. P5-08 remains **IN PROGRESS**;
P5-08.8 closeout is now in progress.

Environment: Windows x64, Node.js 24.18.0, pnpm 11.14.0, Playwright 1.64.1, previously installed Chromium
(revision 1248). Ports 3000/3100/3101 were free before execution.

| Check                        | Command                                                                              | Result                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Unit suite                   | `pnpm test`                                                                          | **1298/1298 passed, 64 files**, 0 failed, 0 skipped, exit 0, 39.81 s |
| Lint                         | `pnpm lint`                                                                          | exit 0                                                               |
| Typecheck                    | `pnpm typecheck`                                                                     | exit 0                                                               |
| Formatting                   | `pnpm format:check`                                                                  | exit 0                                                               |
| Whitespace                   | `git diff --check`                                                                   | exit 0                                                               |
| Development E2E collection   | `playwright test --list --project=chromium`                                          | 95 tests / 13 files                                                  |
| Development E2E              | `playwright test -c playwright.config.ts --project=chromium --workers=1 --retries=0` | **94 passed, 1 failed, 0 skipped**, exit 1, ~2.5 min                 |
| Configured production build  | `pnpm build` (synthetic env)                                                         | exit 0, `BUILD_ID 27HuND1PHLOtZ_9as3Sug`                             |
| No-env production build      | `pnpm build` (no integration vars)                                                   | exit 0, `BUILD_ID _vk60Nn8xbp-1lVMyVqMu`                             |
| Production smoke             | `playwright.production.config.ts`                                                    | **8/8 passed**, exit 0, 14.3 s                                       |
| W-01 registration production | opt-in Chromium wrapper for `registration.production.spec.ts`                        | **1/1 passed**, exit 0, 6.5 s                                        |

The unit baseline was 1295 before the W-01/W-02 regressions; the current count is **1298**, consistent with
the three added regressions.

### The single development failure

`auth.spec.ts:252` — “real full-document departure retires authentication before returning” — failed with a
Playwright strict-mode violation: `getByTestId("array-canvas")` resolved to two elements during a real
`location.assign` navigation, with the page snapshot still mid-load. The application renders one array canvas
per structure panel, and a single isolated diagnostic run of that one test (one worker, zero retries) passed
1/1. It was therefore classified as a **navigation-timing flake under the mandated one-worker dev run**, not an
application regression, and it was not retried to manufacture a suite pass; the initial full-suite result
stayed 94/95. P5-08.7.1 later established the cross-document root cause and applied the synchronization
correction below.

### P5-08.7.1 — navigation test hardening

**Scope:** only `tests/e2e/auth.spec.ts`, only the affected test. No application source, dependency or
lockfile change.

**Reproduction.** Re-running the unmodified test five times in one fresh-server run reproduced **3 failed /
2 passed**. Every failure had the same signature: `getByTestId("array-canvas")` resolved to two elements during
the real `location.assign`, both reported `hidden`, while the captured page snapshot at failure showed the
settled destination playground with exactly one Array canvas.

**Root cause and confidence.** The application renders exactly one `ArrayCanvas` per document (the only
`data-testid="array-canvas"` producer, mounted once through `StructureRenderer` → `ArrayView`); the signed-in
login document renders none. A document-start `MutationObserver` on the destination saw no state with two
canvases, and every failure snapshot showed one. The duplicate is therefore a **cross-document resolution
artifact while the `location.assign` document swap is in flight**, not a genuine rendering defect. Confidence:
**high** for the transient-document-swap classification; the exact Chromium/Playwright internal that briefly
surfaces both documents was not separately instrumented.

**Correction.** The test now waits for the intended destination URL and its load state before querying
destination content:

```ts
await page.waitForURL((url) => url.pathname === "/" && url.searchParams.get("departure") === "1")
await page.waitForLoadState("load")
await expect(page.getByTestId("array-canvas")).toBeVisible()
```

This is pure synchronization. It adds no `.first()`/`.last()`/`.nth()`, sleeps, inflated timeouts, forced
interactions, retries or skips, and it keeps the full-document departure (`location.assign`), the return
navigation, the anonymous-state check and the protected-state assertions unchanged.

**Targeted verification.** Three independent runs, each with a fresh `next dev`, one worker, zero retries and
the existing guards: **1/1 passed, exit 0** each (10.1 s, 9.0 s, 9.0 s).

**Final full development E2E.** One run of the complete default guarded Chromium suite, one worker, zero
retries: **95/95 passed, 13 files, 0 failed, 0 skipped, 0 flaky**, exit 0, ~2.6 min.

**Static validation.** `pnpm lint`, `pnpm typecheck`, `pnpm format:check` and `git diff --check` all exited 0
after the correction. Only `tests/e2e/auth.spec.ts` and the six authorized documentation files differ from
HEAD.

### Build provenance

Both variants were built from the authorized working tree (227/227 source files identical, all `.env*`
excluded, `node_modules` junction, Next telemetry disabled, server AWS-denying preload preserved). Configured
values were synthetic only: `NEXT_PUBLIC_API_BASE_URL=http://localhost:3100`, region `eu-north-1`, pool
`eu-north-1_TEST123`, client `syntheticClient123`. The no-env build had all four absent. Distinguishability:
`localhost:3100` appears in 3 configured client chunks and 0 no-env chunks; both builds produced distinct
`BUILD_ID`s and the same five static routes.

### Evidence

`build/evidence/p5087-regression-20261130/` (gitignored, `MANIFEST.sha256`, 82 entries): preserved
pre-existing `test-results/` artifacts, unit/lint/typecheck/format logs, development and production JSON
reports and logs, the isolated diagnostic, build logs, provenance and build manifests. The original 94/95
failure and its 1/1 isolated diagnostic remain unchanged in this directory.

`build/evidence/p5087-1-navigation-hardening-20261130/` (gitignored, `MANIFEST.sha256`, 25 entries): the
pre-fix five-run reproduction (3 failed / 2 passed), the document-start observer diagnostic, the three
targeted runs, the final full-suite JSON/log, and the post-correction lint/typecheck/format logs.

The unit suite (1298/1298), both isolated production builds, the 8/8 production smoke and the 1/1 W-01
registration result were **not** rerun in P5-08.7.1 because no application source, test outside the affected
scenario, dependency or lockfile changed; their P5-08.7 evidence remains valid. Andrii's original BFCache JSON
remains unavailable on this workstation and was not recreated.

## P5-08.8 — closeout and PR preparation (P5-08.8.1)

**Status:** documentation closeout prepared; the pull request has **not** been created or merged. The local
P5-08 implementation and regression work (P5-08.1–P5-08.7.1) is **complete**. Overall P5-08 closeout is
**PENDING** on the mandatory gates below.

> **Historical pre-merge record.** This P5-08.8.1 section is retained as written on 2026-11-30 before the PR was
> opened. The later post-merge closeout below supersedes its "pending" status; the evidence, navigation finding
> and limitations here are unchanged.

### Reconciled final regression evidence

| Evidence                                    | Result                       | Notes                               |
| ------------------------------------------- | ---------------------------- | ----------------------------------- |
| Unit suite                                  | **1298/1298 PASS, 64 files** | P5-08.7; unchanged                  |
| Final Chromium development E2E              | **95/95 PASS, 13 files**     | P5-08.7.1; one worker, zero retries |
| Chromium production smoke                   | **8/8 PASS**                 | P5-08.7                             |
| Chromium registration production            | **1/1 PASS**                 | P5-08.7; W-01                       |
| Configured production build                 | **PASS**                     | `BUILD_ID 27HuND1PHLOtZ_9as3Sug`    |
| No-env production build                     | **PASS**                     | `BUILD_ID _vk60Nn8xbp-1lVMyVqMu`    |
| Lint, typecheck, format, `git diff --check` | **PASS**                     | exit 0 each                         |

The original **94/95** development run is preserved and is not erased by the later 95/95 result.

### Navigation synchronization finding

- Pre-fix reproduction of the unmodified test: **2/5 PASS** (3 failures), same strict-mode duplicate signature.
- Cause: cross-document resolution during the `location.assign` document swap, not an application render defect.
- Correction: **six inserted test-only lines** waiting for the destination URL and its load state; no
  application implementation changed and no assertions weakened.
- Post-fix targeted executions: **3/3 PASS**.
- Final complete Chromium suite: **95/95 PASS**.

### Evidence inventory (verified, gitignored, not committed)

| Directory                                               | Manifest entries | Integrity |
| ------------------------------------------------------- | ---------------- | --------- |
| `build/evidence/p5084b3-verification-20261130/`         | 11               | matches   |
| `build/evidence/p5085-cors-verification-20261130/`      | 17               | matches   |
| `build/evidence/p5087-regression-20261130/`             | 82               | matches   |
| `build/evidence/p5087-1-navigation-hardening-20261130/` | 25               | matches   |

Andrii's original BFCache JSON remains unavailable on this workstation. The live password-challenge screenshots
exist in the external operator conversation only. No evidence files were invented, and raw verification
artifacts, credentials, user identifiers and environment files are not committed.

### Mandatory gates at the P5-08.8.1 checkpoint (satisfied 2026-11-30)

- The `dev/valentyn` → `main` pull request must be opened and merged (P5-08.8).
- **Actual Node 24 GitHub Actions execution** must be observed on that PR/merge; the workflow is configured for
  Node 24 and pnpm 11.14.0, but configuration alone is not evidence of a real run.
- **Vercel Ignored Build Step** behaviour after PR #3 must be confirmed: the operator reports "only build
  pre-production", but that setting alone does not prove a production build was skipped.

These were the P5-08 closeout gates at the P5-08.8.1 checkpoint. **They were satisfied on 2026-11-30; see the
post-merge closeout below.** They are distinct from the **P5-09** deployed-release gates (deployed Node 24
runtime, approved production HTTPS origin/CORS, deployed device-tracking gate, deployed `Retry-After` emission
and cross-origin exposure, backend/API Gateway exposure review, true gateway 5xx/429 CORS, deployed frontend
origin, live multi-page pagination and final release verification). Neither CR-1 nor A-05 is waived; AWS remains
on the Free Plan; **production release is NOT AUTHORIZED**.

## P5-08.8 — post-merge closeout (2026-11-30)

**Status:** **COMPLETE WITH QUALIFIED ACCEPTANCE.** The P5-08.8 post-merge closeout gates are **SATISFIED** on
the operator-supplied evidence below. This is a dated reconciliation note; it supersedes the P5-08.8.1
"pending" statuses without rewriting that pre-merge record. **P5-09 is IN PROGRESS. Production release is NOT
AUTHORIZED.**

### Git baseline (read-only verification)

- Branch `dev/valentyn`; HEAD `f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098` — the PR #4 merge commit
  (`Merge pull request #4 from akio-q/dev/valentyn`).
- Local `main`, local `dev/valentyn`, `origin/main` and `origin/dev/valentyn` are synchronized at `f3c4ea8`;
  divergence `0` ahead / `0` behind; working tree clean.
- Actual `origin/dev/andriy` remains at `8d9f90427c9a1c716b553ad4715c44d58e35d2dd`.
- Merge parents `59a8d38` (main before merge) and `e1378b2` (PR head) corroborate the merge.

### Operator-supplied post-merge evidence

| Source | Observation                                                                                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub | PR #4 merged into `main`; PR Quality gate PASS; `main` workflow #9 SUCCESS in 1m 36s; Node.js 24.22.3 at setup; CI unit 1298/1298 PASS.                                                                                                                                                                                                                             |
| Vercel | Preview deployments succeeded. Production deployment after PR #3 (`59a8d38`, ID `DrKTnM6kF`) **Canceled**; production deployment after PR #4 (`f3c4ea8`, ID `D1GE6aovp`) **Canceled**. Both show "The deployment was canceled because the Ignored Build Step command is configured to skip this build." Node.js Version Override displayed as 24.x instead of 26.x. |

These observations come from the external operator conversation; the screenshots are not in this repository and
were not independently inspected here. The repository baseline above is independently verified read-only.

### Evidence distinctions (do not conflate)

1. **Actual Node 24 GitHub Actions execution:** VERIFIED by the supplied operator evidence (24.22.3).
2. **Vercel Node 24 project/override configuration:** operator-observed (24.x vs 26.x default).
3. **Actual deployed Vercel Node 24 runtime:** **NOT VERIFIED.**
4. **Production deployment cancellation by Ignored Build Step:** VERIFIED by the supplied operator evidence.
5. **Successful production deployment of `f3c4ea8`:** **NOT VERIFIED and not implied** — the production build
   for that commit was canceled/skipped. This does **not** establish that no production deployment exists: an
   earlier successful production deployment may exist. A successful deployment of the current baseline is simply
   not verified.

### Closeout gate outcomes

- `dev/valentyn` → `main` pull request: **MERGED** (PR #4).
- Actual Node 24 GitHub Actions execution: **PASS** (operator evidence; not re-executed locally).
- Vercel Ignored Build Step skipping production: **PASS** (operator evidence for PR #3 and PR #4).
- Local regression matrix, evidence manifests and navigation-test hardening: unchanged from P5-08.8.1.

**P5-08 is therefore COMPLETE WITH QUALIFIED ACCEPTANCE.** The qualified scopes, W-03 deferral and CR-1/A-05
scopes below still apply. The remaining deployed-release gates belong to P5-09 and are listed next.

## Outstanding verification and release gates

| Gate                                                          | Status                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployed `Retry-After` emission and browser header exposure   | NOT VERIFIED. Synthetic fixtures establish neither.                                                                                                                                                                                                                                                                                                                                                   |
| Localhost CORS (documented origin)                            | QUALIFIED — P5-08.5 verified localhost origin, GET/POST preflight, Content-Type/Authorization, public 200, unauthenticated 401 and non-allowed-origin rejection. True gateway 5xx/429 CORS remain NOT VERIFIED.                                                                                                                                                                                       |
| Deployed-origin, gateway 5xx/429 and Retry-After exposure     | NOT VERIFIED — deployed-origin CORS requires backend/API Gateway review and P5-09 origin approval; deployed `Retry-After` emission and its browser exposure are separate and both unverified. Absence of `Access-Control-Expose-Headers` locally is not proof of deployed behaviour.                                                                                                                  |
| Actual BFCache restoration                                    | ACCEPTED FOR CHROMIUM LOCAL SYNTHETIC SCENARIOS ONLY (6/6, independent review GO). Firefox, WebKit, deployed browsers and real devices are NOT VERIFIED; the original JSON is unavailable on this workstation.                                                                                                                                                                                        |
| Remaining browser matrix                                      | QUALIFIED. Targeted Firefox/WebKit development and production smoke accepted; no full parity, mobile, motion or BFCache claim.                                                                                                                                                                                                                                                                        |
| Live `NEW_PASSWORD_REQUIRED`                                  | QUALIFIED — P5-08.6 operator-executed manual acceptance (2026-11-30) of the challenge screen, validation, completion, Signed In and sign-out. Operation sequence, pending-field clearing, focus, live Cancel and console remain unverified; see below.                                                                                                                                                |
| P5-08 local implementation and regression (P5-08.1–P5-08.7.1) | COMPLETE — implementation, qualified acceptances, final local regression and navigation-test hardening are recorded; see the P5-08.8 closeout section above.                                                                                                                                                                                                                                          |
| Final offline regression (P5-08.7)                            | COMPLETE — 1298/1298 unit, lint/typecheck/format/diff, 8/8 production smoke and W-01 registration 1/1 passed; the initial 1-worker development E2E was 94/95, then P5-08.7.1 hardened the one navigation test (three targeted 1/1 runs) and the full suite passed 95/95.                                                                                                                              |
| P5-08 closeout (P5-08.8)                                      | **COMPLETE WITH QUALIFIED ACCEPTANCE** — PR #4 merged; Node 24 CI and Vercel Ignored Build Step verified on operator evidence (2026-11-30 post-merge closeout). Not production authorization.                                                                                                                                                                                                         |
| Updated Node 24 CI                                            | **PASS** — operator-observed: Quality gate PASS, `main` workflow #9 SUCCESS (1m 36s), Node 24.22.3, unit 1298/1298. Not re-executed in this checkpoint.                                                                                                                                                                                                                                               |
| Vercel Ignored Build Step after PR #3                         | **PASS** — operator-observed: production builds for PR #3 (`59a8d38`, `DrKTnM6kF`) and PR #4 (`f3c4ea8`, `D1GE6aovp`) canceled by the Ignored Build Step; previews succeeded.                                                                                                                                                                                                                         |
| Deployed Vercel Node 24 runtime                               | **NOT VERIFIED** — Vercel override observed as 24.x, but the PR #3/#4 production builds were canceled, so a successful deployment of the current baseline is not verified (an earlier production deployment may exist). Build-time Node 24 is verified; whether a request-time Node runtime gate applies to an entirely static output must be evaluated against actual deployment artifacts in P5-09. |
| P5-09 deployed release gates                                  | Separate: deployed Node 24 runtime, approved production HTTPS origin/CORS, device tracking, environment and final release verification.                                                                                                                                                                                                                                                               |

> **2026-12-01 clarification:** “Build-time Node 24 is verified” in the historical row refers to the
> isolated local builds (Node.js 24.18.0). The operator-reported GitHub Actions run used Node.js 24.22.3
> and is separate CI evidence. [P5-09](p5-09-acceptance.md#evidence-provenance-and-deployed-revision)
> records operator-confirmed Node.js 24.x metadata for six deployed Vercel Functions. Direct Vercel
> build-time Node evidence remains **NOT VERIFIED**. No build was rerun for this clarification.

P5-06 remains qualified: initial listing and renewal observations do not verify live multi-page pagination or independently captured offline failure traffic. Earlier network-guard, SDK lifecycle/migration and deployment limitations remain as recorded in the linked acceptance records and [deployment guide](deployment.md). AWS remains on the Free Plan. These scoped acceptances do not authorize production release. P5-08 is **complete with qualified acceptance**; the P5-09 deployment gates above remain open and **production release is NOT AUTHORIZED**.

## P5-08.6 — live `NEW_PASSWORD_REQUIRED` (qualified manual acceptance)

**Status:** COMPLETE WITH QUALIFIED MANUAL ACCEPTANCE (2026-11-30) of the operator-executed scope only. The
operator created, used and deleted a dedicated development test account and completed the live challenge
manually; this record captures that evidence and the parts that remain unverified. No further live
authentication or AWS account operation is authorized.

### Operator-executed evidence (2026-11-30)

- A dedicated development test user was created; email verified, account enabled, initial state
  `FORCE_CHANGE_PASSWORD`, and the user was added to the `teachers` group.
- Local StructLab displayed **Set a New Password** after sign-in with a temporary password. New password and
  confirmation fields appeared; no email field was displayed; **Update Password** and **Cancel** were
  available.
- Empty-field and mismatched-password validation passed according to the operator.
- The first challenge session was interrupted and the original temporary password was lost. A subsequent
  attempt successfully completed **Update Password**; StructLab displayed **Signed In** with **View Students**,
  **Back to playground** and **Sign Out** available.
- Cognito **Confirmed** status was confirmed by the operator; **Sign Out** returned to the empty login form;
  test-account deletion was confirmed by the operator.
- Screenshots were reviewed in the external operator conversation, not in this repository. No local screenshot
  files exist and none were invented.
- The exact account-recovery procedure between the interrupted and successful attempts was **not independently
  recorded** and is not assumed.

### Remaining unverified for the live challenge

Unless additional actual evidence is produced, these remain unverified: the exact live Cognito operation
sequence; network-request absence during invalid input; password-field clearing while submission was pending;
heading focus; live Cancel behaviour; live missing-required-attribute handling; a clean browser console; and
the cause of the initial session interruption. Previously accepted synthetic evidence still covers the
applicable behaviours; this manual acceptance does not establish exhaustive live authentication verification.

### Synthetic versus live evidence

The existing acceptance is **synthetic**: `tests/e2e/auth.spec.ts` (`real NEW_PASSWORD_REQUIRED submits only
missing normalized attributes`) runs the installed SDK against exact FIFO Cognito transport fixtures with the
network guard blocking live traffic. It proves the request/response contract and the challenge UI, but it is
not live Cognito evidence. Live verification must be a manual operator run against the real development pool.

### Required Cognito user state

- Status **`FORCE_CHANGE_PASSWORD`** — the only state that yields `NEW_PASSWORD_REQUIRED` on sign-in. Created
  with a temporary password and **without** a permanent password (or an admin reset that forces a change).
- Username is the email address (the backend documents email-based sign-in).
- Membership in the **`teachers`** group, so the post-challenge session is a valid teacher for later
  protected-listing checks. Group membership does not itself trigger the challenge; it is required for the
  account to be representative.
- Attributes: `email` present and verified. If the pool marks `name`/`phone_number`/etc. as required and they
  are absent, the challenge will also render those dynamic attribute fields — this is expected and should be
  recorded as observed, not treated as a defect.

### Temporary-password prerequisites

- The temporary password must satisfy the pool password policy (a weak value is rejected by Cognito).
- It is single-use: successful challenge completion replaces it with the chosen permanent password.
- It must be entered only into the live form; it is never stored by the application and must not be captured
  in evidence, logs, screenshots or the terminal history.

### Expected frontend behaviour

- After entering email + temporary password and **Sign In**: heading **"Set a New Password"** receives focus;
  the description explains that only requested details are collected; there is **no** email/password sign-in
  field.
- Fields: **New password**, **Confirm new password** (`autocomplete="new-password"`), plus exactly the
  any-missing required attributes the pool reports; buttons **Update Password** and **Cancel**.
- Local validation before any request: empty password/confirmation and password confirmation mismatch show
  inline errors and focus the first invalid field; no network call is made.
- On submit both password fields are cleared immediately; the temporary password never enters React state.
- **Cancel** retires the attempt, clears detached inputs and returns to the sign-in form.
- On acceptance: heading **Signed In**, with **View Students**, **Back to playground** and **Sign Out**. Local
  **Sign Out** returns to the sign-in form.

### Required evidence

Observed operation sequence `InitiateAuth:USER_SRP_AUTH` → `RespondToAuthChallenge:PASSWORD_VERIFIER` →
`RespondToAuthChallenge:NEW_PASSWORD_REQUIRED` → accepted; the challenge screen and the Signed In screen;
empty/duplicate-submission validation; cleared password fields; clean console without hydration errors. No
passwords, tokens, session ids, canonical usernames or protected records in any artifact.

### Account side effects and cleanup

- The temporary password is consumed; the chosen permanent password becomes the account credential.
- The account persists in the pool unless disabled or deleted (a change requiring separate approval).
- Device metadata may be recorded by the SDK only if the pool has device tracking enabled; ADR-009 requires
  it disabled, and an unexpected device challenge is a side effect to record, not resolve here.
- Cleanup: after evidence capture, **disable or delete the disposable user** under separate approval. Never
  reset or modify an existing teacher account to induce the challenge.

### AWS Console procedure (manual, separately approved)

1. AWS Console → **Cognito** → **User pools** → select the development pool (region `eu-north-1`, pool id from
   the configured environment; do not print values).
2. **Users** → **Create user**. Enter a disposable email, mark it verified, and **do not** send an invitation.
3. Choose **Set a password** with a strong temporary value and **do not** create a permanent password, so the
   status becomes `FORCE_CHANGE_PASSWORD`.
4. After creation, add the user to the **`teachers`** group (Users → user → **Group membership** → Add).
5. Confirm **Sign-in status / User status = `FORCE_CHANGE_PASSWORD`** and that no required attribute is
   unintentionally absent.

### Frontend verification procedure (manual, separately approved)

1. Ensure `.env.local` holds the documented dev API and Cognito identifiers (already configured; do not print).
2. `pnpm dev`, open `http://localhost:3000/login`.
3. Sign in with the disposable email and temporary password; confirm the **Set a New Password** screen and
   that no email field is shown.
4. Submit empty, then mismatched, values to confirm local validation without network calls.
5. Enter a policy-compliant new password (and any requested attributes) and **Update Password**.
6. Confirm **Signed In**; **do not** open **View Students** (protected data retrieval is out of scope). Sign
   Out and confirm return to the sign-in form with cleared fields.
7. Capture sanitized evidence and then perform cleanup under the approved step.

### Decisions requiring operator approval

- Create one disposable development teacher test account in `FORCE_CHANGE_PASSWORD` in the `teachers` group.
- Perform one live sign-in and challenge completion with that account.
- Disable or delete the disposable account afterward.
- Any of the above must not touch an existing teacher account. These decisions were approved and the run was
  executed on 2026-11-30 within the qualified scope recorded above; the procedure below is retained as
  reference, and no further live authentication is authorized.
