# Changelog

All notable changes to StructLab are documented here. This project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Browser-only teacher Cognito SRP sign-in at `/login`, memory-only per-document sessions, local logout and `NEW_PASSWORD_REQUIRED` support.
- P5-06 protected `/admin/students` listing, session-scoped pagination, authenticated adapter with bounded first-401 GET replay, and recovery/expiry invalidation. Implementation is complete; manual acceptance is qualified and production release is not authorized.
- Added responsive Register and Teacher Login links to the Playground header.

### Fixed

- P5-08.4b registration pre-hydration input loss (W-01) by keeping the server-rendered fields and submit button inert until a hydration flag flips, without changing validation, trimming or single-shot submission. P5-08.4b Access Denied focus recovery (W-02) from an enclosing ancestor while unrelated controls keep focus. The W-03 re-login input-clearing finding remains open and deferred.
- P5-07 minimatch advisory remediation through compatible parent dependency updates: resolved versions 11.0.9 and 3.1.5; the three pre-existing ESLint plugin peer exclusions remain unresolved.
- P5-07 array reduced-motion hydration mismatch by extending the existing initial-animation-suppression boundary over array slots and items. The initial decorative normal-motion slot entrance is intentionally removed; subsequent motion remains.
- Phase 6 visualizer operation boundaries and trace reset, Linked List traversal and target selection, and Queue/Deque explanations of conceptual and engine complexity.
- Phase 6 registration Unicode validation and session expiry/renewal guidance. The intermittent registration `beforeunload` test was synchronized with React effects; historical OBS-01 remains unconfirmed.

### Documentation

- [Phase 6 acceptance](docs/p6-acceptance.md): approved remediation complete, offline and public API checks passed, and the controlled AWS update succeeded. Manual acceptance and the independent final review remain qualified. Final deployed verification is incomplete and Final Production Release is not authorized.

- [P5-09 acceptance and closeout](docs/p5-09-acceptance.md): records the successful controlled Production deployment, qualified manual live acceptance (including [pagination: 20 records on page one and 1 on page two](docs/p5-09-acceptance.md#live-functional-acceptance)), approved demonstration data retention and outstanding release gates. P5-09.7 passed independent documentation re-review, offline pre-commit checks and local phase checkpoint checks. The operator accepted those results within their recorded scope; final production release is not authorized.
- [P5-08 acceptance and handoff](docs/p5-08-acceptance.md): P5-08.4b qualified cross-browser and isolated local production acceptance, P5-08.5 qualified localhost-CORS acceptance, P5-08.6 qualified live `NEW_PASSWORD_REQUIRED` manual acceptance of the operator-executed scope, the P5-08.7 final regression record (1298/1298 unit, both isolated builds, 8/8 production smoke and W-01 registration passed; initial development E2E 94/95, then P5-08.7.1 corrected one navigation test's cross-document synchronization and the full suite passed 95/95), the P5-08.8.1 closeout and PR preparation, the P5-08.8 post-merge closeout (PR #4 merged; actual Node 24 CI run at 24.22.3 with Quality gate PASS and unit 1298/1298; Vercel Ignored Build Step canceled the production builds for PR #3 and PR #4), CR-1/A-05 scoped verification records, Chromium-only actual-BFCache acceptance, and the open W-03 disposition. P5-08 is complete with qualified acceptance.
- [P5-05 acceptance and handoff](docs/p5-05-acceptance.md): COMPLETE WITH APPROVED VERIFICATION DEFERRALS, prior offline verification, independent PASS WITH LIMITATIONS review, operator live sign-in acceptance and mandatory pending release gates. This is not production release authorization.
- [P5-06 acceptance and handoff](docs/p5-06-acceptance.md): historical operator-reported listing and renewal from a local frontend, partial pagination coverage at that checkpoint, and the CR-1/A-05 deferrals to P5-08. [P5-08](docs/p5-08-acceptance.md#cr-1--accepted-for-deterministic-offline-verification-only) later accepted CR-1 for deterministic offline verification and A-05 for offline and guarded synthetic-browser verification; neither is waived.
- [P5-07 acceptance and P5-08 handoff](docs/p5-07-acceptance.md): completed dependency/hydration work, automated verification, independent PASS WITH NONBLOCKING FINDINGS, qualified operator manual observations, and all remaining release gates. No deployment is authorized.

### Tooling

- Opt-in `playwright.compatibility.config.ts` and `playwright.production.compatibility.config.ts` targeted Firefox 157.0/WebKit 27.2 development and isolated-production smoke configurations. The default `playwright test` collection remains Chromium-only and unchanged.
- Frontend Node.js 24.x standardization under ADR-010; pnpm remains 11.14.0 and backend Lambda remains `nodejs22.x`.
- Chromium Playwright E2E is part of the required GitHub Actions Quality gate and fails the job on flaky tests.

## [1.0.0] - 2026-11-09

First release: five data structures in one interactive canvas.

### Added

- **Single-page shell** with header tabs, keyboard navigation, and `?structure=` deep links. Every panel stays mounted so each structure keeps its state, and inactive panels pause playback.
- **Array** visualizer with append, insert, and remove, capacity tracking, and a reallocation trace.
- **Stack** visualizer with push and pop, a top pointer, and depth tracking.
- **Queue** visualizer with enqueue and dequeue, head and tail pointers, and capacity tracking.
- **Deque** visualizer with push and pop at both ends and front and back pointers.
- **Doubly linked list** visualizer with prepend, append, insert, remove, and traversal, plus address labels, bidirectional SVG pointer links, and pointer detach, relink, and repair.
- **Trace engine** with immutable frames, stepping, autoplay, speed control, reset, step log, and complexity badges shared by every structure.
- **Inspector** with structure-specific metadata, pointer details, and integrity status.
- **Playback controls** with keyboard shortcuts for stepping and play or pause.
- **Accessibility**: tablist semantics, inert inactive panels, a skip link, polite live step announcements, labelled canvas regions, and `prefers-reduced-motion` support.
- **Responsive layout** with a mobile playback dock and scrollable canvases checked at 360, 768, 1024, and 1440 pixels.
- **Test suites** covering 374 Vitest unit tests and 12 Playwright end-to-end tests.
- **CI quality gate** on GitHub Actions covering lint, typecheck, unit tests, formatting, and build.
- **Documentation** for architecture, roadmap, conventions, decisions, contributing, and deployment.

### Performance

- Framer Motion features load lazily through `LazyMotion` in strict mode.
- Canvases are memoized and trace-heavy callbacks are stabilized.
- Critical-path JavaScript for `/` dropped from 737.5 KB to 647.9 KB, and the largest client chunk from 292.1 KB to 171.9 KB.

### Tooling

- Next.js App Router, React 19, TypeScript strict mode, Tailwind CSS 4, shadcn/ui, Framer Motion, and lucide-react.
- ESLint with zero warnings allowed, Prettier with the Tailwind plugin, Vitest with jsdom, and Playwright for end-to-end coverage.

[Unreleased]: https://github.com/akio-q/struct-lab/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/akio-q/struct-lab/releases/tag/v1.0.0
