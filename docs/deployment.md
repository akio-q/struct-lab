# Deployment

StructLab is a Next.js App Router application with a public playground, registration and teacher sign-in. `/` is prerendered and works without AWS integration configuration. Functional registration and Cognito sign-in require their corresponding public configuration; the separately deployed backend provides API services. No frontend AWS credentials or Cognito client secret belong in the configuration.

## Target

Vercel is the reference host. The repository contains no `vercel.json`. The defaults below describe the frontend build; production integration environment setup and acceptance remain P5-09 work. P5-06 protected listing retains qualified manual acceptance; P5-07 minimatch/hydration hardening has completed local acceptance, **not** production or deployment approval; P5-08 end-to-end verification is **complete with qualified acceptance**. The [P5-08 acceptance record](p5-08-acceptance.md) tracks the current P5-09 handoff and gates; the [P5-06 record](p5-06-acceptance.md) preserves qualified listing acceptance, the [P5-05 record](p5-05-acceptance.md) preserves the earlier authentication checkpoint, and the [P5-07 record](p5-07-acceptance.md) preserves the hardening closeout.

| Setting         | Value                               |
| --------------- | ----------------------------------- |
| Framework       | Next.js                             |
| Install command | `pnpm install --frozen-lockfile`    |
| Build command   | `pnpm build`                        |
| Output          | Next.js default (`.next`)           |
| Node.js         | 24.x                                |
| Environment     | public integration values as needed |

`package.json` pins `packageManager` to `pnpm@11.14.0`, so Corepack resolves the same pnpm version locally, in CI, and on Vercel.

Node.js 24.x is the supported frontend major for local development, CI and future Vercel deployments. The currently verified local version is 24.18.0 with pnpm 11.14.0. [Vercel supports Node.js 24.x](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) and rolls minor/patch updates within the selected major; `engines.node` is deliberately `24.x`, not a patch pin.

Per [ADR-010](decisions.md#adr-010-frontend-nodejs-24-runtime-standardization), the separate backend AWS Lambda runtime remains `nodejs22.x`; the two repositories do not need matching Node majors. Frontend Node 22 verification was not performed and is superseded. No Vercel project settings were changed or deployments triggered by this decision. Verify the actual deployed frontend runtime separately in P5-09.

## First-time Vercel setup

1. Sign in to Vercel and choose **Add New → Project**.
2. Import the `akio-q/struct-lab` GitHub repository.
3. Keep the detected framework preset **Next.js**.
4. Confirm **Root Directory** is the repository root.
5. Expand **Build & Output Settings** and set the install command to `pnpm install --frozen-lockfile` and the build command to `pnpm build`.
6. Confirm **Node.js Version** is 24.x for future frontend deployments.
7. During separately approved P5-09 setup, configure the required public integration values from `.env.example` for the intended environments; a playground-only build needs none.
8. Deploy only after the applicable approvals and release gates are satisfied.

Vercel creates a production deployment from `main` and a preview deployment for every other branch and pull request.

## Environment variables

The public playground requires no AWS integration configuration. Registration requires `NEXT_PUBLIC_API_BASE_URL`; teacher sign-in requires `NEXT_PUBLIC_COGNITO_REGION`, `NEXT_PUBLIC_COGNITO_USER_POOL_ID` and `NEXT_PUBLIC_COGNITO_CLIENT_ID`. These are public build-time values, not secrets; never supply a client secret. For local overrides, copy `.env.example` to `.env.local`; that file is gitignored and must not be committed.

Production configuration in **Project → Settings → Environment Variables** for the relevant environments (Production, Preview, Development) remains P5-09 work, together with actual Vercel Node 24 runtime verification, production HTTPS origin/CORS approval, gateway error CORS, deployed Cognito device-tracking verification and final release acceptance. No Vercel or AWS settings are changed by this documentation checkpoint.

Before any production release, the P5-09 deployed gates must close: CR-1 and A-05 are accepted only for their documented offline and guarded-synthetic scopes; actual Chromium BFCache is accepted for six local synthetic scenarios and does not cover Firefox, WebKit, deployed browsers or real devices; localhost CORS is verified within its qualified scope, but true gateway 5xx/429 CORS, deployed-origin CORS, and deployed `Retry-After` emission and browser exposure remain NOT VERIFIED and require a backend/API Gateway exposure-configuration review plus P5-09 deployed-origin approval; live `NEW_PASSWORD_REQUIRED` has qualified manual acceptance of the operator-executed scope only, with the exact operation sequence and several interaction details still unverified. P5-08.7 final regression passed the unit, static, build, production-smoke and W-01 checks; its initial development E2E was 94/95, then P5-08.7.1 established the cross-document root cause, applied the smallest test synchronization correction, and the full suite passed 95/95. P5-08 is **complete with qualified acceptance**: PR #4 merged, and the operator evidence shows an actual Node 24 GitHub Actions run (24.22.3, Quality gate PASS) and Vercel Ignored Build Step cancellation of the production builds for PR #3 and PR #4. The deployed Vercel Node 24 runtime is still NOT VERIFIED. Operator-reported P5-06 live listing and renewal do not close those gates or prove multiple-page live pagination. SDK migration ownership remains open; see the [P5-08 acceptance record](p5-08-acceptance.md) and [P5-06 acceptance](p5-06-acceptance.md).

## Continuous integration and deployment

The two systems have separate jobs:

- **GitHub Actions** (`.github/workflows/ci.yml`) runs the **Quality gate** on every pull request and push to `main`: lint, typecheck, unit tests, formatting, and a production build. It never deploys.
- **Vercel** builds and hosts the result of each branch.

Keep both green. CI is the required branch protection check; Vercel preview failures are visible on the pull request but do not replace the quality gate.

## Preview deployments

Each pull request gets its own URL. Use it to review visual and interaction changes, and include the link in PR notes when a change is layout-heavy.

Preview deployments run against the same code as the branch, so they are the fastest way to check a fix on a phone-sized viewport before merging.

## Production deployment

Merging to `main` normally triggers a production deployment. **As of 2026-11-30 the Vercel Ignored Build Step is configured to skip production builds**, so merges to `main` produce canceled/skipped production deployments rather than a deployed site; this was observed for PR #3 (`59a8d38`) and PR #4 (`f3c4ea8`). A production deployment therefore requires a separately approved configuration change before the checks below can run; temporarily changing the Ignored Build Step is only one possible controlled-deployment mechanism, and the exact mechanism remains pending review and separate operator approval. After a real production deployment finishes:

1. Open `/` and confirm the canvas renders all five tabs.
2. Run one operation per structure as a smoke test.
3. Confirm `?structure=linked-list` deep links resolve.
4. Check the browser console for hydration errors.

Playwright does not run on Vercel; the end-to-end suite remains a local phase-checkpoint gate. For a local production check:

```powershell
pnpm build
pnpm start
```

## Vercel Ignored Build Step verification (manual, do not change the setting)

The project is configured to **only build pre-production**. Configuration alone does not prove a production
build was actually skipped, so the operator verified the actual behavior after PR #3 and PR #4:

1. Vercel → Project → **Deployments** → locate the deployment for the merge commit.
2. Confirm the production deployment is marked **Canceled/Skipped** by the Ignored Build Step, and that no
   production build ran for that commit.
3. Confirm the corresponding pull-request **Preview** deployment still built normally.
4. Record the commit SHA, deployment identifier and reason shown by Vercel in the external operator record.
5. Do **not** modify the Ignored Build Step setting as part of this verification.

**Observed 2026-11-30 (operator evidence):** preview deployments succeeded; the production deployments for PR #3
(`59a8d38`, ID `DrKTnM6kF`) and PR #4 (`f3c4ea8`, ID `D1GE6aovp`) were both **Canceled**, with the reason "The
deployment was canceled because the Ignored Build Step command is configured to skip this build." The Node.js
Version Override displayed 24.x instead of 26.x. This satisfies the P5-08.8 Ignored Build Step closeout gate. It
does **not** verify a deployed Vercel Node 24 runtime: the PR #3 and PR #4 production builds were canceled, so a
successful deployment of the current baseline is not verified, although an earlier successful production
deployment may exist. Deployed-runtime evidence remains a P5-09 gate. Re-run these steps if the setting or the
deployment behavior changes.

## Rollback

Use **Deployments → … → Instant Rollback** to point production at a previous successful deployment. Rollback is a hosting action only; it does not change `main`. Follow up with a revert commit on `main` so the repository and the deployed code agree.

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
