# P5-06.5c remaining audit hardening — evidence

Date: 2026-11-29

Scope: test-only completion of A-02, A-03, A-04, A-08 and additional production
Activity route-lifecycle coverage. No production application, auth runtime,
adapter, controller, hook, UI, dependency, classifier, guard or server-guard
change is included.

Baseline: `dev/valentyn` at `4552e38c56723e7240a5bd0107e5f7ff5c50cf07`,
`origin/main` at `52917a3eb1aca6a6498b0bdaa1a5e348a2278633`, 19 ahead / 0
behind, `origin/main` an ancestor. Node 24.18.0, pnpm 11.14.0, Next.js 16.4.6,
React 19.3.0, amazon-cognito-identity-js 6.3.22.

## A-02 — Trace artifact hygiene

`playwright.config.ts` now uses `trace: "off"`. The production and BFCache
configurations already used `trace: "off"`; no project-level override enables
tracing. Retries, coverage, guards, service-worker blocking, synthetic
fixtures, sanitized diagnostics and reporters are unchanged. This prevents new
credential-bearing automatic traces; it does not sanitize or delete historical
trace artifacts.

## A-03 — Strict production document/RSC/privacy evidence

The production admin test now reads real response bodies and fails on any body
read error. It validates exact application origin and pathname, classifier
document/RSC/prefetch classification, HTTP status, content type, successful
body consumption and nonempty bodies. Protected synthetic markers cover names,
groups, student IDs, opaque cursors, access tokens, ID tokens, refresh tokens
and `teacherHint`; diagnostics are fixed labels, counts and lengths only.

Observed against the isolated configured production build:

- Document: `200`, `text/html; charset=utf-8`, 18,072 bytes.
- Prefetch: two responses, both `200`, `text/x-component`, 502 and 8,379 bytes.
- Navigation: no separate navigation response; `satisfied-from-cached-prefetch`
  (the installed router reused the prefetched payload).
- Protected markers absent: 8/8 across the document and both prefetch bodies.
- Protected API requests before route activation: 0; after activation: 1.
- Unverified response classes: 0.

The test distinguishes an observed prefetch response, an observed navigation
response, a navigation satisfied from cached prefetch, and unverified classes.
It does not require extra network traffic when the router correctly reuses a
prefetch.

## A-04 — Navigation synchronization

The repeated `router.push` inside `expect.poll` was replaced with: wait for the
real router, register the RSC response observation, push exactly once, wait for
the intended URL, and verify the RSC status and application UI. The focused
development test passes (`1/1`) and still asserts that client navigation is
application traffic, not protected API traffic. The historical F-02 timeout is
not claimed to be conclusively root-caused.

## A-08 — Hydrated production indicator

A dedicated production test activates the real admin page and asserts, in the
hydrated DOM, that `nextjs-portal` is absent, the accessible button
`Open Next.js Dev Tools` is absent, and the `Cache disabled` / `Cold cache`
text is absent. Role and text queries pierce open shadow roots. No Next.js
configuration or application UI was changed to hide tooling.

## Production Activity lifecycle

Both scenarios run against the isolated configured production build.

Scenario A (authenticated away/back): sign in, open the listing, start a held
incremental page, leave through the real `Back to playground` link, return via
SPA history. The returned route loads a different first page with the cursor
omitted, the same document remains, old accepted and held records do not
reappear, and the held obsolete response cannot publish. Requests were
`[null, cursor, null]` with exact bearer matches `[true, true, true]`.

Scenario B (session retirement while inactive): load records, start a held
incremental page, leave through the real link, reach the existing session
interface client-side, sign out while admin is inactive, and return in the same
document. Protected content is suppressed, no protected GET occurs while
unauthenticated, and old records/cursors are not restored. A different
synthetic session is then established in the same document; the replacement
listing starts at page one with only its expected access token. Requests were
`[null, original cursor, null]` with exact bearer matches
`[true, true, true]`, and the retired held response could not publish.

Evidence boundary: these tests cover React effect cleanup, controller state
retirement and visible DOM behavior through ordinary SPA history/Activity. They
do not claim physical memory zeroization, complete hidden-DOM erasure or actual
browser BFCache restoration. Actual BFCache remains a mandatory P5-08 gate.

## Verification

| Check                                                      | Result                                         |
| ---------------------------------------------------------- | ---------------------------------------------- |
| Focused A-04 development test                              | 1/1 passed                                     |
| Focused A-01/A-09 (`recovery-failure`, `renewable-expiry`) | 61/61 passed                                   |
| Full Vitest                                                | 1,222/1,222 passed, 64 files                   |
| `pnpm lint`                                                | exit 0                                         |
| `pnpm typecheck`                                           | exit 0                                         |
| `pnpm format:check`                                        | pass                                           |
| Development Playwright                                     | 90/90 passed                                   |
| Root `pnpm build`                                          | native exit 0                                  |
| Isolated configured build                                  | native exit 0, buildID `rHC8kMpSSGgvcJNjG6ufN` |
| Isolated no-env build                                      | native exit 0, buildID `8_her6LbXbLSbCDAqoG1W` |
| Production smoke                                           | 8/8 passed, native exit 0                      |
| `git diff --check`                                         | exit 0                                         |

The configured build received exactly the four synthetic variables; the no-env
build received none. The smoke run verified the recorded configured/no-env build
IDs before and after execution. Owned isolated copies were removed afterwards.

## Failed-run ledger

- Production smoke attempt 1: native exit 1. Only Scenario B failed, on an
  ambiguous `getByRole("heading", { name: "Students" })` selector that also
  matched `Registered Students`. Corrected to a level-1 heading selector; rerun
  passed 8/8. No lifecycle assertion failed.
- `pnpm format:check` while the isolated copies existed: exit 1 because
  Prettier scanned copied UI files outside the repository ignore paths. After
  owned cleanup, the repository check passed. No repository formatting
  regression.

## Dispositions and remaining gates

- A-01, A-09: corrected and permanently covered; no production change in this
  checkpoint.
- A-02, A-03, A-04, A-08: addressed by this test-only checkpoint.
- A-05: **APPROVED DEFERRAL — P5-08**. Manual retry behavior is unchanged; no
  Retry-After or enforced backoff is implemented; full backend retry-policy
  compliance is not claimed.
- A-06: native isolated-build exit evidence preserved.
- A-07: the loopback comparison established equivalence only for the tested
  redirect scenario; no concrete current outbound regression is established;
  guards are not universal egress sandboxes.
- Focused independent F1/F2 re-review, live P5-06.6 acceptance, actual BFCache
  (P5-08), live challenge (P5-08), CORS (P5-08/P5-09), Vercel Node 24/device
  tracking (P5-09), Node 24 CI, SDK migration ownership and P5-07 findings
  remain open.

No live AWS, Cognito, API, deployment or credential/secret inspection occurred.
Production application code, dependencies and guard enforcement are unchanged.
