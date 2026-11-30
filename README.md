# StructLab

[![CI](https://github.com/akio-q/struct-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/akio-q/struct-lab/actions/workflows/ci.yml)

StructLab is an interactive visual playground for fundamental data structures. The first release covers arrays, stacks, queues, deques, and doubly linked lists in a single-page canvas with step-by-step traces.

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- shadcn/ui
- Framer Motion
- lucide-react

## Status

v1.0.0 is released. All five structures are complete.

- [x] Single-page shell with URL-synced tabs and preserved state
- [x] Array, stack, queue, deque, and doubly linked list visualizers
- [x] Shared trace engine with stepping, autoplay, and complexity
- [x] Inspector, step log, and pointer details
- [x] Keyboard navigation, live announcements, and reduced motion
- [x] Responsive canvas with a mobile playback dock
- [x] CI quality gate for lint, typecheck, tests, formatting, and build

See the [roadmap](docs/roadmap.md) for the full plan and the [changelog](CHANGELOG.md) for release contents.

Post-v1 integration: P5-06 protected student listing retains **qualified manual acceptance**. P5-07 navigation and security hardening is **complete** (2026-11-29): the minimatch advisory was remediated and the array reduced-motion hydration warning corrected with automated, independent, and operator-reported manual acceptance. [P5-07 acceptance](docs/p5-07-acceptance.md) records the evidence and limits; [P5-06 acceptance](docs/p5-06-acceptance.md) retains its qualified scope. P5-08 end-to-end verification is **complete with qualified acceptance**: the P5-08.4b cross-browser matrix and isolated local production smoke are complete with **qualified** acceptance (2026-11-30), P5-08.5 localhost CORS is complete with **qualified** acceptance of its verified localhost scope only, P5-08.6 live `NEW_PASSWORD_REQUIRED` is complete with **qualified** manual acceptance of the operator-executed scope, actual Chromium BFCache is accepted for six local synthetic scenarios only, and the W-03 re-login input finding remains open and deferred. [P5-08 acceptance](docs/p5-08-acceptance.md) records these. P5-08.7 final regression passed the 1298/1298 unit suite, static checks, both isolated builds, 8/8 production smoke and the W-01 registration regression; the initial development E2E was 94/95, then P5-08.7.1 corrected one navigation test's synchronization and the full suite passed 95/95, so P5-08.7 is complete. The local P5-08 implementation and regression work is complete; PR #4 merged with an actual Node 24 GitHub Actions run (24.22.3, Quality gate PASS) and the Vercel Ignored Build Step canceled the production builds for PR #3 and PR #4 (operator evidence), so P5-08 is **complete with qualified acceptance**. P5-09 frontend deployment is **in progress**. True gateway 5xx/429 CORS, deployed-origin CORS and deployed `Retry-After` exposure, the deployed Vercel Node 24 runtime, live multi-page pagination and other mandatory release gates remain open; production release is **not authorized**.

## Requirements

- Node.js 24.x (currently verified locally: 24.18.0)
- pnpm 11.14.0

Node.js 24.x is the supported frontend major for local development, CI and future Vercel deployments ([ADR-010](docs/decisions.md#adr-010-frontend-nodejs-24-runtime-standardization)). The separate backend AWS Lambda runtime remains `nodejs22.x`; frontend and backend do not need matching Node majors.

If pnpm is not installed globally, enable it through Corepack:

```powershell
corepack enable pnpm
```

## Local setup

```powershell
git clone https://github.com/akio-q/struct-lab.git
cd struct-lab
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

No environment variables are required for the playground. The public, non-secret configuration for the API integration is documented in `.env.example`:

| Variable                           | Purpose                                |
| ---------------------------------- | -------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL`         | Base URL of the StructLab HTTP API     |
| `NEXT_PUBLIC_COGNITO_REGION`       | Cognito region for teacher sign-in     |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | Cognito user pool for teacher sign-in  |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID`    | Cognito app client for teacher sign-in |

`NEXT_PUBLIC_*` values are inlined at build time and are not secrets. Copy `.env.example` to `.env.local` (gitignored) for local overrides. Public registration uses the typed client in `src/lib/api/`.

### Teacher sign-in

Teacher sign-in is implemented at `/login` using browser-only Cognito SRP. The `NEW_PASSWORD_REQUIRED` challenge is supported in code but has not been live-verified. Sessions are memory-only: a reload clears authentication, and tokens are not written to persistent browser storage. P5-05 is **COMPLETE WITH APPROVED VERIFICATION DEFERRALS**; see its [historical acceptance record](docs/p5-05-acceptance.md). The P5-06 protected `/admin/students` listing and HTTP integration are implemented. On 2026-11-29 the operator reported successful local live teacher listing, natural expiry and manual renewal; live multi-page pagination and independently captured offline failure traffic remain unverified. CR-1 clock-rollback credential usability and A-05 retry policy are accepted only within their documented offline/guarded-synthetic scopes; they are not waived. Actual BFCache is accepted only for six Chromium local synthetic scenarios, and the W-03 re-login input finding remains open. Localhost CORS is verified within its qualified scope, and the live password challenge has qualified manual acceptance of the operator-executed scope only; Firefox/WebKit/deployed coverage, true gateway 5xx/429 and deployed-origin CORS, deployed `Retry-After` exposure and the unverified parts of the live challenge remain open. Production release is not authorized; see the authoritative [P5-08 acceptance](docs/p5-08-acceptance.md) and [P5-06 acceptance](docs/p5-06-acceptance.md) records. Automated tests use synthetic fixtures and do not contact AWS.

### Public student registration & health

Open `/register` directly; the playground header is unchanged. Registration needs only `NEXT_PUBLIC_API_BASE_URL`, not Cognito configuration. Without a valid API URL, the page shows an unavailable state and sends nothing; the playground still works.

- Name and group are trimmed and validated against the backend’s UTF-16 length and serialized UTF-8 byte limits. Only those two fields are sent.
- A confirmed `201` displays the server’s receipt. Nothing is generated locally or silently reset.
- Registrations are not idempotent. Uncertain outcomes (including timeout, network errors, `429`, `5xx`, and invalid responses) are never retried automatically. Values remain editable; another submission requires explicit acknowledgement of the duplicate risk. Ask your teacher to check the roster first.
- **Check API status** performs one `getHealth()` / `GET /health` request per press. It never runs on mount, polls, or gates registration. A failed check is informational.
- The current backend CORS allowlist includes only `http://localhost:3000`. Other deployment origins need separate operator approval; this task does not change AWS settings.

Automated tests do not contact AWS or Cognito. Vitest blocks unmocked fetches. Playwright starts its own server with a local API URL (overriding local env files), mocks API responses with `page.route()`, and automatically blocks/fails unexpected external or unmocked API requests across the entire suite. Stop any existing port-3000 server before `pnpm test:e2e`. Missing/invalid configuration is covered in unit tests; the E2E server uses one configured browser bundle. A health check against a live endpoint, or a real registration, requires separate operator approval.

Playwright browsers are not installed by `pnpm install`. Install them once before running end-to-end tests:

```powershell
pnpm exec playwright install
```

## Scripts

| Command             | Description                           |
| ------------------- | ------------------------------------- |
| `pnpm dev`          | Start the development server          |
| `pnpm build`        | Create a production build             |
| `pnpm start`        | Serve the production build            |
| `pnpm lint`         | Run ESLint with zero warnings allowed |
| `pnpm typecheck`    | Type-check with TypeScript            |
| `pnpm test`         | Run Vitest unit tests                 |
| `pnpm test:watch`   | Run Vitest in watch mode              |
| `pnpm test:e2e`     | Run Playwright end-to-end tests       |
| `pnpm format`       | Format the repository with Prettier   |
| `pnpm format:check` | Check formatting without writing      |

## Verification

Before every commit:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
```

Before phase checkpoints:

```powershell
pnpm test:e2e
pnpm build
```

## Continuous integration

Every pull request targeting `main` runs `.github/workflows/ci.yml`, which covers lint, typecheck, unit tests, formatting, and a production build. The required branch protection check is **Quality gate**.

## Contributing

See [contributing](docs/contributing.md) for local setup, the change workflow, testing expectations, and the pull request checklist.

## Project structure

```text
src/
├─ app/            # App Router layout, page, and global styles
├─ components/
│  ├─ ui/          # shadcn/ui primitives
│  ├─ shell/       # Header, tabs, and playground shell
│  └─ structures/  # Self-contained structure modules
├─ hooks/          # Shared hooks
├─ lib/            # Site configuration, structure types, and utilities
└─ test/           # Vitest setup
tests/
└─ e2e/            # Playwright end-to-end specs
```

## Branches

`main` is the integration branch. Personal development branches are `dev/valentyn` and `dev/andriy`.

Do not commit directly to `main`. Keep feature work on a personal branch and merge milestones into `main` with a merge commit. See [collaboration conventions](docs/conventions.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)
- [Collaboration conventions](docs/conventions.md)
- [Contributing](docs/contributing.md)
- [Deployment](docs/deployment.md)
- [P5-07 acceptance and P5-08 handoff](docs/p5-07-acceptance.md)
- [Architecture decisions](docs/decisions.md)
- [Agent instructions](AGENTS.md)

## Deployment

The public playground works without AWS integration configuration. Functional registration requires the public API URL, and Cognito sign-in requires the corresponding public Cognito configuration in `.env.example`. P5-09.2 configuration and P5-09.3 configuration/read-only review are complete on operator evidence; Production-only integration settings, API CORS/exposure configuration and deployed Cognito device tracking are recorded in the [P5-09 INTERIM acceptance record](docs/p5-09-acceptance.md). Actual deployed behaviour remains unverified; controlled deployment and final production release are **not authorized**.

- Framework preset: Next.js
- Install command: `pnpm install --frozen-lockfile`
- Build command: `pnpm build`
- Node version: 24.x

Future frontend deployments must use Node.js 24.x. The original runtime standardization changed no Vercel settings; the operator subsequently set the project to 24.x under separate approval. Actual Vercel build execution and applicable deployed runtime verification remain P5-09 tasks.

See [deployment](docs/deployment.md) for project setup, previews, rollback, and troubleshooting.
