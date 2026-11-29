# P5-07 Navigation and Security Hardening Acceptance

**Checkpoint:** P5-07.6 — 2026-11-29

**Status:** P5-07 COMPLETE — implementation, automated verification, independent review, and operator-reported manual playground acceptance. This is not production release authorization.

**Next development stage:** P5-08 — End-to-end verification. See the [roadmap](roadmap.md) and [handoff](#p5-08-handoff-for-andrii) below.

This record closes only the two documented P5-07 objectives: the minimatch advisory and the array-canvas reduced-motion hydration warning. Prior [P5-05](p5-05-acceptance.md) and [P5-06](p5-06-acceptance.md) acceptance records remain historical and unchanged. No P5-08 implementation, AWS change, deployment, or production release is authorized by this checkpoint.

## Baseline and completed changes

- Repository `struct-lab`, branch `dev/valentyn`; implementation HEAD and actual remote `dev/valentyn` matched at `17469216b42d75eb7b51d2b3809b6f768bca32d2` before this documentation change. `origin/main` was `52917a3eb1aca6a6498b0bdaa1a5e348a2278633`, an ancestor, 23 ahead / 0 behind. The working tree was clean. Local Node.js 24.18.0; pnpm 11.14.0. The documentation change is not yet committed or pushed.
- `ef5c9fd5aa7f421205897b46c55b9b7d8ac28c23` — `fix(deps): remediate minimatch security advisory`: lockfile-only commit. Compatible parent updates replaced affected minimatch 10.2.6; the resolved and installed graph retains 11.0.9 and 3.1.5. Root declarations, package-manager security settings, and the exact Cognito SDK pin were unchanged; no direct minimatch dependency or unsupported major override was added.
- The parent paths are `eslint@10.15.0` and `@eslint/config-array@0.23.7` (both require minimatch `^11.0.5`), plus `@typescript-eslint/typescript-estree@8.74.0` and `@ts-morph/common@0.29.1` (both require `^11.0.1`); all resolve 11.0.9. The TypeScript-ESLint family is aligned at 8.74.0; `eslint-config-next` remains 16.4.6. The `shadcn@4.23.1 → ts-morph@28.0.0 → @ts-morph/common@0.29.1` transition and incidental Babel, Browserslist, CSS-tooling, and utility updates were accepted after compatibility review. The locally available shadcn 4.23.0 and 4.23.1 `tailwind.css` files were byte-identical; this does not verify every shadcn CLI transformation.
- `17469216b42d75eb7b51d2b3809b6f768bca32d2` — `fix(array): resolve reduced-motion hydration mismatch`: extends the existing `AnimatePresence initial={false}` boundary over both slot backgrounds and items in `src/components/structures/array/canvas.tsx` and adds `tests/e2e/array-hydration.spec.ts`. The regression remained byte-for-byte unchanged through pre-fix RED and post-fix GREEN runs. The initial decorative normal-motion slot fade/scale entrance is intentionally removed; later slot/item animations, stable keys, reduced-motion behavior, autoplay policy, and mounted-panel state remain. No explicit capacity-shrink operation was added: capacity reduction is reached by stepping or resetting backward across a growth trace.

## Automated and independent evidence

The P5-07.4 implementation-agent execution, not a new P5-07.6 run, recorded:

| Check                                               | Recorded outcome                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Lint, typecheck, formatting, Git whitespace         | PASS                                                                                    |
| Vitest                                              | 1,222/1,222 passed in 64 files                                                          |
| Development Playwright                              | 92/92 passed in 13 files; Chromium, default 8 workers; zero failures, skips, or retries |
| Separate fresh-server hydration regression          | 2/2 passed without retries                                                              |
| Guarded synthetic production build                  | PASS; static `/`, `/_not-found`, `/admin/students`, `/login`, `/register`               |
| Full, production, and development dependency audits | Exit 0, zero findings in each                                                           |
| Lockfile-only peer check                            | **Exit 1**: three pre-existing ESLint-plugin peer-range exclusions, not resolved        |

The unchanged regression exercises real server-rendered slots and normal/reduced-motion full-document re-entry. The preserved pre-fix run passed the normal case and failed the reduced-motion case on slot opacity/transform mismatch; two independent fresh-server post-fix runs passed. P5-07.4 additionally matched all 92 discovered to 92 executed cases and inspected logs without the documented array-slot hydration warning. Passing tests do not establish universal hydration safety. Cold Array navigation alone was an unreliable diagnostic in earlier investigations; re-entry after a hydrated shell made the regression meaningful. Production-browser hydration, other browsers, and actual BFCache were not established by this development Chromium suite.

P5-07.5a independently inspected the commit, dependency metadata and installed Motion behavior, production diff, test, and preserved logs without rerunning suites. Verdict: **INDEPENDENT REVIEW PASS WITH NONBLOCKING FINDINGS**. The LOW finding is coupled slot-removal timing: when rewind/reset removes slots together with an animated item, slot backgrounds can briefly remain until the item exit completes. The behavior was not removed. The test's diagnostic timing and SSR-count assertions also bound its coverage; the three pre-existing ESLint peers continue to exclude ESLint 10 even though lint passed.

Before the P5-07.5 commit, the repository-required lint, typecheck, 1,222/1,222 Vitest tests (64 files), formatting, and staged whitespace check passed again. The two-file commit was pushed without force; actual remote and local HEAD matched, requested file hashes were unchanged, and the working tree was clean. The full E2E suite/build were not unnecessarily repeated at that checkpoint.

## Operator manual acceptance — 2026-11-29

The operator reported completing the local playground scenarios with normal and reduced motion: initial loads, full-document re-entry, browser-console inspection, capacity 4 → 8 growth, trace rewind across growth, direct reset and rapid navigation, branching after rewind, Append/Insert/Remove/Pop/Clear, keyboard and playback controls, and switching among persistently mounted panels. The operator reported **no relevant hydration error** and no noticeable defect from the LOW coupled slot-removal timing behavior; it remains accepted as nonblocking, not corrected. These are operator observations and screenshots, not independent agent-run browser acceptance. No live AWS authentication or student data was needed.

Browser Network screenshots showed expected development application traffic, but do **not** establish comprehensive network-egress attestation. Synthetic public identifiers and the test-server AWS-denying preload alone do not guard all browser traffic. No production deployment, other-browser hydration, production-browser hydration, live service behavior, or universal absence of hydration warnings is claimed.

## Remaining limitations and release gates

- P5-06 retains **qualified** manual acceptance. Initial live listing and visible renewal were operator-observed; live multiple-page student pagination and independently captured offline failure traffic remain unverified. Do not turn synthetic authorization, pagination, or renewal assertions into live evidence.
- **CR-1** clock-rollback credential usability requires correction and deterministic offline verification in P5-08; **A-05** Retry-After/backoff remains an approved P5-08 deferral. Neither is waived; both are mandatory production release gates.
- Actual BFCache and live `NEW_PASSWORD_REQUIRED` remain unverified. Any account creation, reset, or other change for a live challenge requires separate approval. Remaining browsers and localhost/gateway error CORS have not been closed by P5-07.
- Three existing peer exclusions (`eslint-plugin-import@2.32.0`, `eslint-plugin-jsx-a11y@6.10.2`, `eslint-plugin-react@7.37.5`) remain unsupported by their declared ESLint 10 ranges. The peer-check exit is 1, not PASS.
- Updated Node 24 GitHub Actions execution, actual Vercel Node 24 runtime, production HTTPS origin/CORS, deployed Cognito device-tracking verification, and deployment acceptance remain open. The exact `amazon-cognito-identity-js@6.3.22` support ends 2027-03-01; continued-operation migration target is 2027-02-15, with owner unassigned. AWS remains on the **Free Plan**.

**Production release is NOT AUTHORIZED.** No previous release gate is closed or waived by this record.

## P5-08 handoff for Andrii

The exact roadmap title is **P5-08 — End-to-end verification**. Its documented work is: correct and verify CR-1; complete A-05 Retry-After/backoff policy; verify actual BFCache (mandatory unresolved gate); verify the live password challenge under separate account-change approval; and check remaining browsers and localhost/gateway error CORS. Retain the qualified P5-06 evidence boundaries, including unverified live multiple-page pagination. P5-09 separately owns the actual deployed Vercel Node 24 runtime, approved production HTTPS origin/CORS, deployed device-tracking gate, environment documentation, and final release verification.

Follow [branch and PR conventions](conventions.md): Andrii works on `dev/andriy`; the personal branches must not be merged directly into each other. The P5-07 commits are on `dev/valentyn`, **not merged into `main`** at this checkpoint; coordinate their PR into `main` and a later normal sync before treating those changes as present on Andrii's branch. Do not begin P5-08 implementation through this documentation closeout.
