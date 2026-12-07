# StructLab Roadmap

This roadmap is the shared execution plan for both developers and their OpenCode agents.

## Status legend

- `[x]` complete
- `[ ]` not started
- `[~]` in progress

## Working agreement

- Work on your personal branch: `dev/valentyn` or `dev/andriy`.
- Never commit application work directly to `main`.
- Sync with `main` before starting a phase.
- Only one person should work on a phase that touches shared files such as `globals.css`, `layout.tsx`, or the shell.
- Before every commit:
  ```powershell
  pnpm lint
  pnpm exec tsc --noEmit
  pnpm test
  ```
- Before phase checkpoints:
  ```powershell
  pnpm build
  ```
- Merge personal branches into `main` with **Create a merge commit**, not squash.
- Do not delete personal branches after merging.

## Phase 0 — Foundation

### 0.1 Scaffold

- [x] Next.js App Router, TypeScript, Tailwind, ESLint
- [x] Git repository connected to GitHub
- [x] Personal branches created

Commit:

```text
chore: scaffold Next.js app with TypeScript and Tailwind
```

### 0.2 UI dependencies

- [x] Framer Motion
- [x] Lucide
- [x] shadcn/ui with Radix Nova preset
- [x] Shared UI primitives

Commit:

```text
chore(ui): initialize shadcn/ui and motion dependencies
```

### 0.3 Design foundation

- [x] Dark-first design tokens
- [x] Geist Sans for UI
- [x] Fira Code for values, addresses, and indices
- [x] StructLab metadata
- [x] Base html/body styling

Commit:

```text
style: add dark-first tokens and Geist/Fira Code typography
```

### 0.4 Tooling

- [x] Prettier and Tailwind class sorting
- [x] Vitest setup
- [x] Playwright setup
- [x] Package scripts for lint, typecheck, test, and build
- [x] `.gitignore` review

Commit:

```text
chore: add formatting, testing, and repository hygiene
```

### 0.5 Documentation baseline

- [x] Finalize README
- [x] Add `.env.example`
- [x] Add site configuration
- [x] Document local setup

Commit:

```text
docs: add project readme and environment template
```

Checkpoint:

```powershell
pnpm lint
pnpm exec tsc --noEmit
pnpm test
pnpm build
git tag -a phase-0 -m "Phase 0: foundation"
git push origin main --tags
```

## Phase 1 — Single-page shell

### 1.1 Shared types and registry

- [x] Structure IDs and metadata
- [x] Complexity types
- [x] Trace types
- [x] Structure registry

Commit:

```text
feat(shell): add structure registry and shared playground types
```

### 1.2 URL synchronization

- [x] Read and validate `?structure=`
- [x] Fallback to `array`
- [x] Update with `window.history.replaceState`
- [x] Support back/forward navigation

Commit:

```text
feat(shell): sync active structure with URL search params
```

### 1.3 Header and tabs

- [x] Brand header
- [x] Accessible structure tabs
- [x] Animated active tab pill
- [x] Keyboard navigation

Commit:

```text
feat(shell): add header and animated structure tabs
```

### 1.4 Playground shell

- [x] Persistent mounted panels
- [x] Inactive panels `inert` and `aria-hidden`
- [x] Active panel rendering
- [x] Suspense boundary
- [x] Responsive page frame

Commit:

```text
feat(shell): compose single-page playground shell
```

### 1.5 Inspector primitives

- [x] Complexity badge
- [x] Pointer inspector
- [x] Step log
- [x] Playback controls shell
- [x] Stage frame

Commit:

```text
feat(inspector): add shared complexity, pointer, and step-log dock primitives
```

### 1.6 Trace engine

- [x] Immutable frame history
- [x] Step forward/back
- [x] Branch truncation
- [x] Reset
- [x] Active-panel pause behavior

Commit:

```text
feat(engine): add generic trace history and stepper primitives
```

Checkpoint:

```powershell
git tag -a phase-1 -m "Phase 1: single-page shell"
git push origin main --tags
```

## Phase 2 — Array and stack

### 2.1 Array engine

- [x] Static mode
- [x] Dynamic mode
- [x] Capacity doubling
- [x] Access, insert, remove, append, pop, clear
- [x] Engine tests

Commit:

```text
feat(array): add trace engine for static and dynamic arrays
```

### 2.2 Array canvas

- [x] Index strip
- [x] Capacity frame
- [x] Empty slots
- [x] Shift animations
- [x] Reallocation animation

Commit:

```text
feat(array): add capacity, index, and shifting visualizer
```

### 2.3 Array integration

- [x] Operation controls
- [x] Complexity badges
- [x] Inspector state
- [x] Empty state

Commit:

```text
feat(array): wire array controls, complexity, and inspector
```

### 2.4 Stack engine

- [x] Push, pop, peek, clear
- [x] Overflow and underflow states
- [x] Engine tests

Commit:

```text
feat(stack): add LIFO engine with overflow and underflow states
```

### 2.5 Stack canvas

- [x] Vertical chamber
- [x] Top pointer
- [x] Push/pop animations
- [x] Overflow/underflow visuals

Commit:

```text
feat(stack): add vertical chamber with push/pop animations
```

### 2.6 Stack integration

- [x] Controls
- [x] Pointer inspector
- [x] Complexity badges
- [x] Empty state

Commit:

```text
feat(stack): wire stack controls and pointer inspector
```

Checkpoint:

```powershell
git tag -a phase-2 -m "Phase 2: array and stack"
git push origin main --tags
```

## Phase 3 — Queue and deque

### 3.1 Queue engine

- [x] Enqueue, dequeue, peek, clear
- [x] Head/tail derivation
- [x] Overflow and underflow
- [x] Engine tests

Commit:

```text
feat(queue): add FIFO trace engine with front and rear pointers
```

### 3.2 Queue canvas

- [x] Horizontal conveyor
- [x] Head/tail tags
- [x] Enqueue/dequeue animations
- [x] Empty state

Commit:

```text
feat(queue): add horizontal conveyor with enqueue and dequeue animations
```

### 3.3 Queue integration

- [x] Controls
- [x] Inspector
- [x] Complexity badges

Commit:

```text
feat(queue): wire queue controls and inspector
```

### 3.4 Deque engine

- [x] Push/pop front
- [x] Push/pop back
- [x] Engine tests

Commit:

```text
feat(deque): add bidirectional trace engine for both ends
```

### 3.5 Deque canvas

- [x] Symmetric pipeline
- [x] Front/back pointers
- [x] Both-end animations
- [x] Empty state

Commit:

```text
feat(deque): add symmetric double-ended pipeline visualizer
```

### 3.6 Deque integration

- [x] Controls
- [x] Inspector
- [x] Complexity badges

Commit:

```text
feat(deque): wire deque controls and inspector
```

Checkpoint:

```powershell
git tag -a phase-3 -m "Phase 3: queue and deque"
git push origin main --tags
```

## Phase 4 — Doubly linked list

### 4.1 Model and integrity

- [x] Nodes with values and addresses
- [x] `prev` and `next` links
- [x] Head/tail
- [x] Integrity checks
- [x] Cycle detection
- [x] Engine tests

Commit:

```text
feat(linked-list): add doubly linked list model with pointer integrity checks
```

### 4.2 SVG links

- [x] Node layout measurement
- [x] Bidirectional SVG paths
- [x] Arrowheads
- [x] Draw-in and retract animations
- [x] Layout transition measurement

Commit:

```text
feat(linked-list): render animated bidirectional SVG pointer links
```

### 4.3 Node operations

- [x] Prepend
- [x] Append
- [x] Insert after/before
- [x] Remove
- [x] Traversal

Commit:

```text
feat(linked-list): add insertion, removal, and traversal animations
```

### 4.4 Pointer surgery

- [x] Detach pointer
- [x] Relink pointer
- [x] Integrity warning
- [x] Repair links

Commit:

```text
feat(linked-list): add interactive pointer detachment and relinking
```

### 4.5 Integration

- [x] Address display
- [x] Inspector
- [x] Playback
- [x] Empty state

Commit:

```text
feat(linked-list): wire addresses, inspector, and playback
```

Checkpoint:

```powershell
git tag -a phase-4 -m "Phase 4: doubly linked list"
git push origin main --tags
```

## Phase 5 — Playback, polish, and release

### 5.1 Playback

- [x] Autoplay
- [x] Speed control
- [x] Keyboard shortcuts
- [x] Reset behavior

Commit:

```text
feat(playback): add autoplay, speed control, and keyboard shortcuts
```

### 5.2 Accessibility

- [x] Focus management
- [x] ARIA live step announcements
- [x] Reduced-motion behavior
- [x] Screen-reader labels

Commit:

```text
feat(a11y): add keyboard navigation and reduced-motion support
```

### 5.3 Responsive polish

- [x] Mobile inspector
- [x] Touch targets
- [x] Canvas overflow behavior
- [x] 360/768/1024/1440 checks

Commit:

```text
style: polish responsive canvas and mobile inspector
```

### 5.4 End-to-end tests

- [x] URL sync
- [x] Tab switching
- [x] Core operations
- [x] Stepper controls
- [x] Mobile smoke test

Commit:

```text
test(e2e): cover URL sync, tab switching, and core operations
```

### 5.5 Performance

- [x] LazyMotion
- [x] Memoized canvases
- [x] Stable selectors
- [x] Bundle review

Commit:

```text
perf: lazy-load motion features and memoize trace rendering
```

### 5.6 CI

- [x] GitHub Actions
- [x] Lint, typecheck, test, build
- [x] Branch protection status checks

Commit:

```text
ci: add lint, typecheck, test, and build quality gate
```

### 5.7 Deployment docs

- [x] Vercel setup
- [x] Contribution guide
- [x] Deployment notes

Commit:

```text
docs: add deployment and contribution guide
```

### 5.8 Release

- [x] Final QA
- [x] Version metadata
- [x] Release notes

Commit:

```text
chore: prepare v1.0.0 release
```

Checkpoint:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
git tag -a v1.0.0 -m "StructLab v1.0.0"
git push origin main --tags
```

## Backend integration checkpoints (post-v1.0.0)

The historical release plan above remains unchanged. Current P5-07 completion and remaining gates live in the [P5-07 acceptance record](p5-07-acceptance.md). The [P5-06 acceptance record](p5-06-acceptance.md) retains its qualified listing status, and the [P5-05 record](p5-05-acceptance.md) preserves the preceding authentication checkpoint.

- [x] **P5-05 — COMPLETE WITH APPROVED VERIFICATION DEFERRALS** (2026-11-28): authentication implementation, independent review and currently authorized manual acceptance. Not production release authorization.
- [x] **P5-06 — Protected Student Listing** (2026-11-29): implementation complete with qualified operator-reported manual acceptance. Initial teacher listing and manual renewal passed; that checkpoint did not verify live multi-page pagination or independently capture offline failure traffic. Independent review returned PASS WITH LIMITATIONS and deferred CR-1 to P5-08 as a mandatory release gate.
- [x] **P5-07 — Navigation and security hardening** (2026-11-29): minimatch advisory remediated and array-canvas reduced-motion hydration corrected; automated checks, independent review and operator-reported manual playground acceptance complete. The [acceptance record](p5-07-acceptance.md) preserves the LOW presence-timing finding, peer exclusions, reliability limits and release gates. This is not production release authorization.
- [x] **P5-08 — End-to-end verification** (2026-11-30; Andrii): CR-1 and A-05 accepted within their documented offline/guarded-synthetic scopes; P5-08.4b cross-browser verification and isolated local production smoke complete with **QUALIFIED** acceptance; six native Chromium BFCache restorations accepted on a local build with synthetic services and data (no Firefox, WebKit, deployed or real-device coverage); P5-08.5 localhost CORS complete with **QUALIFIED** acceptance of the verified localhost scope, leaving deployed-response verification to P5-09; P5-08.6 live `NEW_PASSWORD_REQUIRED` complete with **QUALIFIED** manual acceptance of the operator-executed scope. P5-08.7 final regression passed the 1298/1298 unit suite, lint/typecheck/format/diff, both isolated production builds, 8/8 production smoke and the W-01 registration regression; the initial 1-worker development E2E was 94/95, then P5-08.7.1 established the cross-document root cause, applied the smallest test synchronization correction (three targeted 1/1 runs) and the full suite passed 95/95, so P5-08.7 is **complete**. The local P5-08 implementation and regression work is complete; PR #4 merged with an actual Node 24 GitHub Actions run (24.22.3, Quality gate PASS) and the Vercel Ignored Build Step canceled the automatic Production attempts for PR #3 and PR #4 (operator evidence), so P5-08 is **COMPLETE WITH QUALIFIED ACCEPTANCE**. W-03 remains open and deferred. See the [P5-08 acceptance record](p5-08-acceptance.md).
- [ ] **P5-09 — Frontend deployment and closeout**: P5-09.1–P5-09.6 are complete within approved scope. **Controlled deployment — SUCCESSFUL. Live functional acceptance — QUALIFIED PASS. Final production release — NOT AUTHORIZED.** The [P5-09 record](p5-09-acceptance.md) distinguishes the accepted Production SHA from the PR #5 repository baseline.
  - [x] P5-09.1–P5-09.3: deployment preparation, saved Vercel/AWS/Cognito configuration and the accepted read-only backend review.
  - [x] P5-09.4–P5-09.6: controlled deployment, qualified live verification and gate review. The operator confirmed HTTP 401 CORS and live multi-page pagination.
  - [x] P5-09.7: documentation preparation and corrections complete. Independent re-review (P5-09.7d), offline pre-commit checks (P5-09.7e), and local phase checkpoint checks (P5-09.7f.1) passed. The operator accepted the [documentation and local verification](p5-09-acceptance.md#p5-097--documentation-review-and-local-verification) within their recorded scope.
  - [x] P5-09 documentation was integrated through PRs #5 and #6; the [Phase 6 record](p6-acceptance.md) verifies the later synchronized implementation baselines.
  - [ ] [Mandatory release checklist](p5-09-acceptance.md#mandatory-release-checklist): actual `Retry-After` emission and browser readability, true gateway 429/5xx CORS, direct Vercel build-time Node and independent Production inlining evidence, final deployed release verification, and explicit operator release authorization remain outstanding. P5-09 confirmed CORS on HTTP 401; [Phase 6](p6-acceptance.md#live-functional-acceptance) expanded the raw HTTP coverage.
  - [ ] [Residual verification limits](p5-09-acceptance.md#scoped-acceptance-and-residual-verification-limits) and [follow-up](p5-09-acceptance.md#deferred-observations-and-follow-up): deployed renewal traffic and BFCache remain independently unverified. Track W-03 (**OPEN / DEFERRED**), W-04 (**OPEN / UX OBSERVATION**), Permissions-Policy warnings of unknown source, and the [unassigned SDK migration](p5-09-acceptance.md#sdk-migration-lifecycle). Backend CDK/CORS alignment was verified in Phase 6. CR-1 and A-05 are **NOT WAIVED**.

Earlier scoped evidence still applies: [P5-06 manual renewal](p5-06-acceptance.md#manual-live-acceptance--operator-report-2026-11-29) used a local frontend with the live development backend; [P5-08](p5-08-acceptance.md) records the qualified live password challenge and the Node 24 GitHub Actions run. None establishes deployed renewal or BFCache.

### P5-10 — Authentication & Registration Navigation

- **Implementation — COMPLETE:** the Playground header links to student registration (`/register`) and teacher sign-in (`/login`).
- **Manual UI acceptance — PASS** (P5-10.2).
- **Independent code review — PASS** (P5-10.3).
- **Full local verification — PASS** (P5-10.3a).
- **Production deployment:** no deployment identity independently captured for this checkpoint; see the [later Phase 6 evidence](p6-acceptance.md#remote-ci-and-vercel-evidence).
- **Live navigation acceptance:** not established at P5-10; subsequent Phase 6 manual functional acceptance is operator-reported.

P5-10.3a ran on Node.js 24.13.1 and pnpm 11.14.0. Unit tests passed 1,299/1,299 across 64 files. The default Chromium suite passed 98/98 end-to-end tests, with zero failed, skipped, flaky, or retried tests. Lint, typecheck, formatting, both Git whitespace checks, and the local production build passed. The pnpm workspace warning was handled with process-scoped `pnpm_config_verify_deps_before_run=warn`; no dependencies were installed.

The earlier registration-form unit-test failure did not recur in P5-10.3a. Historical OBS-01 remains unconfirmed; the separately captured intermittent failure was corrected and reviewed in Phase 6.

### Phase 6 — Code Review Remediation, Controlled Deployment and Functional Acceptance

- **Implementation — COMPLETE** within the approved scope.
- **Final offline verification — PASS:** 2,038 standard results and one separate temporary guarded Chromium result.
- **Controlled AWS deployment — SUCCESSFUL. Public API functional acceptance — PASS.**
- **Manual functional acceptance — QUALIFIED**, operator-reported.
- **Independent final review — QUALIFIED PASS.** Documentation closeout is complete as a change, pending operator Git acceptance.
- **Final deployed verification — INCOMPLETE. Final Production Release — NOT AUTHORIZED.** Mandatory live A-05 evidence and exact Vercel Production evidence remain open; CR-1 and A-05 are not waived.

See the [Phase 6 acceptance record](p6-acceptance.md) for finding dispositions, evidence provenance, and narrow rollback readiness.

## Original v1 deferred scope (historical)

- User accounts
- Saved custom structures
- Light theme
- Trace sharing via URL
- Challenge mode
- Backend or API layer
- Image export
