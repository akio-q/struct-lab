# Deployment

StructLab is a Next.js App Router application with a public playground, registration and teacher sign-in. `/` is prerendered and works without AWS integration configuration. Functional registration and Cognito sign-in require their corresponding public configuration; the separately deployed backend provides API services. No frontend AWS credentials or Cognito client secret belong in the configuration.

## Target

StructLab uses **Vercel Hobby** and the existing **AWS Free Plan** integration. The repository contains no `vercel.json`. The [Phase 6 acceptance record](p6-acceptance.md) tracks the controlled AWS deployment, public API results, qualified manual acceptance, and open release evidence. The [P5-09 acceptance record](p5-09-acceptance.md) preserves the historical controlled frontend deployment and the mandatory release checklist.

| Setting         | Value                               |
| --------------- | ----------------------------------- |
| Framework       | Next.js                             |
| Install command | `pnpm install --frozen-lockfile`    |
| Build command   | `pnpm build`                        |
| Output          | Next.js default (`.next`)           |
| Node.js         | 24.x                                |
| Environment     | public integration values as needed |

`package.json` pins `packageManager` to `pnpm@11.14.0`, so Corepack resolves the same pnpm version locally, in CI, and on Vercel.

Node.js 24.x is the supported frontend major for local development, CI and future Vercel deployments. The Phase 6 final local checks used 24.13.1 with pnpm 11.14.0. [Vercel supports Node.js 24.x](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) and rolls minor/patch updates within the selected major; `engines.node` is deliberately `24.x`, not a patch pin.

Per [ADR-010](decisions.md#adr-010-frontend-nodejs-24-runtime-standardization), the separate backend AWS Lambda runtime remains `nodejs22.x`; the two repositories do not need matching Node majors. Frontend Node 22 verification was not performed and is superseded. At P5-09, the operator confirmed Node.js 24.x in metadata for six deployed Vercel Functions. Direct build-time Node version evidence remains **NOT VERIFIED**.

## First-time Vercel setup

1. Sign in to Vercel and choose **Add New → Project**.
2. Import the `akio-q/struct-lab` GitHub repository.
3. Keep the detected framework preset **Next.js**.
4. Confirm **Root Directory** is the repository root.
5. Expand **Build & Output Settings** and set the install command to `pnpm install --frozen-lockfile` and the build command to `pnpm build`.
6. Confirm **Node.js Version** is 24.x for future frontend deployments.
7. During separately approved P5-09 setup, configure the required public integration values from `.env.example` for the intended environments; a playground-only build needs none.
8. Deploy only after the applicable approvals and release gates are satisfied.

Vercel targets Production from `main` and Preview from other branches and pull requests, subject to the project's build-skip settings.

## Environment variables

The public playground requires no AWS integration configuration. Registration requires `NEXT_PUBLIC_API_BASE_URL`; teacher sign-in requires `NEXT_PUBLIC_COGNITO_REGION`, `NEXT_PUBLIC_COGNITO_USER_POOL_ID` and `NEXT_PUBLIC_COGNITO_CLIENT_ID`. These are public build-time values, not secrets; never supply a client secret. For local overrides, copy `.env.example` to `.env.local`; that file is gitignored and must not be committed.

The P5-09 record documents the four integration variables as configured in Vercel for **Production only**, not Preview or Development. Local tooling can run without those values. The populated example targets the shared, manually managed AWS `dev` backend; integrated testing against it requires separate authorization. Local, Preview, and Production describe frontend build and hosting scopes. Vercel Production does not imply a separate AWS production environment, and neither a separate preview URL nor a local build isolates backend data or identity.

The operator confirmed Production domain approval, deployed API CORS/exposure configuration and deployed Cognito **Don't remember** device tracking in P5-09. P5-09 observed Production-origin CORS on HTTP 401. P6-03e.1 later checked both approved origins on health, preflights and anonymous listing and confirmed CORS on the four Unicode validation responses using the Production origin. These were raw HTTP checks. Actual `Retry-After` emission, JavaScript readability of a present header, and true gateway `429`/`5xx` CORS remain unverified. See the [Phase 6 release gates](p6-acceptance.md#cr-1-and-a-05-release-gates).

P6-02.1 aligned the backend CDK reference with the documented Production origin and `retry-after` exposure. P6-03d later verified that the existing API already matched and required no CORS mutation. The controlled AWS changes were limited to create-student code and the registration route throttle; the shared backend environment did not change. Local checks, remote GitHub Actions, and separately authorized live acceptance provide distinct evidence.

## Continuous integration and deployment

The two systems have separate jobs:

- **GitHub Actions** ([CI workflow](../.github/workflows/ci.yml)) runs the required **Quality gate** for pull requests targeting `main`, pushes to `main`, and manual runs. It installs dependencies with `pnpm install --frozen-lockfile`, then runs lint, typecheck, unit tests, formatting, a production build, and Chromium E2E. It never deploys.
- **Vercel** builds and hosts the result of each branch.

After installing Chromium and its system dependencies, the CI job runs:

```bash
pnpm test:e2e --project=chromium --global-timeout=600000 --fail-on-flaky-tests
```

Playwright has a 10-minute global timeout within the 12-minute E2E step and the 20-minute Quality gate job. A test that passes only on retry still fails the gate.

Keep both green. CI is the required branch protection check; Vercel preview failures are visible on the pull request but do not replace the quality gate.

## Preview deployments

Each pull request gets its own URL. Use it to review visual and interaction changes, and include the link in PR notes when a change is layout-heavy.

Preview deployments use the associated branch revision and Preview-scoped environment settings. The operator confirmed a new Preview after PR #5; the accepted Production deployment remained Ready. Preview deployment does not establish live Production integration or real-device coverage.

## Production deployment

The historical P5-09 [Production deployment](https://struct-lab-playground.vercel.app), `5gNpmHWmK`, used
`f3c4ea8cd0f2c629ba22a911f4bc13de6cff3098` and was Ready at that checkpoint. The PR #5
repository baseline, `5fe51b28422b72d9bd00d402f368d246ebd39cab`, differs only in documentation and is not
the accepted deployed SHA. **Controlled deployment — SUCCESSFUL. Live functional acceptance — QUALIFIED PASS.
Final production release — NOT AUTHORIZED.**

For Phase 6, the operator reported Production operational. The exact current serving deployment ID, full
source SHA, build-time Node.js version, and deployment-specific integration inlining remain unverified.
Documentation-only frontend merges may trigger Vercel; record the resulting deployment identity and CI
status separately when available. The implementation baseline and its CI run do not establish deployment
of a later documentation revision.

At P5-09 the operator intentionally retained the 21 then-confirmed demonstration records. See the
[retention decision](p5-09-acceptance.md#retained-demonstration-data) before planning any data cleanup.

For a future separately approved Production deployment and smoke check:

1. Open `/` and confirm the canvas renders all five tabs.
2. Run one operation per structure as a smoke test.
3. Confirm `?structure=linked-list` deep links resolve.
4. Check the browser console for hydration errors.

Use the same Chromium project, timeout, and flaky-test flags for local phase-checkpoint verification with the guarded local test server. A local pass does not replace the required GitHub Actions result for the revision under review. Playwright does not run on Vercel, and live deployment acceptance requires separate authorization.

For a local production-build smoke check:

```powershell
pnpm build
pnpm start
```

## Vercel Ignored Build Step verification (manual, do not change the setting)

**Observed 2026-11-30 before the controlled deployment (operator evidence):** the Ignored Build Step
was set to **Only build pre-production**, and the Node.js Version Override displayed 24.x instead of
26.x. Preview deployments succeeded. The automatic Production attempts for PR #3 (`59a8d38`, ID
`DrKTnM6kF`) and PR #4 (`f3c4ea8`, ID `D1GE6aovp`) were both **Canceled**: "The deployment was
canceled because the Ignored Build Step command is configured to skip this build." This satisfied the
P5-08.8 Ignored Build Step closeout gate. The later controlled Production attempt (`5gNpmHWmK`) used
the same PR #4 SHA and succeeded; it was Ready at the operator's last verification.

For a future verification, proceed only with separate approval:

1. In **Vercel → Project → Deployments**, locate the specific automatic deployment attempt. Verify its
   deployment ID, **Production** environment and Git SHA together.
2. Record the outcome and reason shown for that attempt. **Canceled/Skipped** with the Ignored Build Step
   reason establishes that this attempt was skipped; another attempt for the same SHA can succeed.
3. Check the associated **Preview** separately and record its own ID, environment, SHA and outcome.
4. Record the observations in the external operator record. Do **not** modify the Ignored Build Step setting.

## Rollback

Before any future approved deployment, identify and preserve the current Ready Production target. On incorrect commit/environment, build failure or serious integration/security regression, stop acceptance and request operator approval for rollback. If supported, use **Deployments → … → Instant Rollback** to restore the previous Production target; verify assignment and preserve or restore the build-skip setting within the approved scope. Hosting rollback does not change Git or undo backend/data operations. No rollback or revert commit is authorized by the closeout.

## Caching and rendering

- `/` is statically prerendered at build time.
- The active structure is read from `?structure=` on the client and written with `history.replaceState`; no request-time rendering is involved.
- Trace state lives in memory only and is intentionally not persisted or shared.
- No image optimization, edge functions, or API routes are configured.

## Custom domain

1. Add the domain in **Project → Settings → Domains**.
2. Apply the DNS records Vercel shows (apex `A`/`ALIAS`, `www` `CNAME`).
3. Wait for verification and certificate issuance.

Update the repository links if the canonical URL changes.

## Troubleshooting

| Symptom                                   | Cause and fix                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Build fails on pnpm version               | `packageManager` and the lockfile disagree; run `pnpm install` locally and commit the lockfile                |
| `Cannot find name 'LayoutProps'`          | Route types are missing; `pnpm typecheck` runs `next typegen` first, so use that script instead of bare `tsc` |
| Build fails on TypeScript                 | Fix locally with `pnpm typecheck`; Vercel does not bypass type errors                                         |
| Preview looks stale                       | Confirm the latest commit is deployed; redeploy from **Deployments**                                          |
| Fonts or motion behave differently online | Check for reduced-motion preferences and blocked requests in the browser                                      |

## Related documentation

- [Architecture](architecture.md) — system design and visual specification
- [Collaboration conventions](conventions.md) — branches, commits, and quality gates
- [Contributing](contributing.md) — local setup and pull request flow
- [P5-06 acceptance](p5-06-acceptance.md) — qualified manual results and mandatory release gates
- [P5-07 acceptance](p5-07-acceptance.md) — completed hardening, evidence limits and P5-08 handoff
