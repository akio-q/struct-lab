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
- [x] CI Quality gate for lint, typecheck, unit tests, formatting, build, and Chromium E2E

See the [roadmap](docs/roadmap.md) for the full plan and the [changelog](CHANGELOG.md) for release contents.

Post-v1 integration adds public student registration, teacher sign-in, and a protected student listing with pagination. The [Phase 6 acceptance record](docs/p6-acceptance.md) documents completed remediation, passing offline checks and public API acceptance, successful controlled AWS deployment, and qualified operator-reported manual acceptance. The independent review returned **QUALIFIED PASS**. Documentation is pending operator Git acceptance; **Final Production Release is NOT AUTHORIZED**. The [P5-09 record](docs/p5-09-acceptance.md) retains its historical deployment and acceptance evidence.

## Requirements

- Node.js 24.x (Phase 6 final local checks: 24.13.1)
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

The Playground header includes **Register** (`/register`) and **Teacher Login** (`/login`). See the [Phase 6 record](docs/p6-acceptance.md#remote-ci-and-vercel-evidence) for the distinction between operator-reported readiness and the unverified exact current Production revision.

No environment variables are required for the playground. The public, non-secret configuration for the API integration is documented in `.env.example`:

| Variable                           | Purpose                                |
| ---------------------------------- | -------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL`         | Base URL of the StructLab HTTP API     |
| `NEXT_PUBLIC_COGNITO_REGION`       | Cognito region for teacher sign-in     |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | Cognito user pool for teacher sign-in  |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID`    | Cognito app client for teacher sign-in |

`NEXT_PUBLIC_*` values are inlined at build time and are not secrets. Copy `.env.example` to `.env.local` (gitignored) for local overrides. Public registration uses the typed client in `src/lib/api/`.

### Teacher sign-in

Teacher sign-in at `/login` uses browser-only Cognito SRP. Sessions are memory-only per document: client navigation preserves the session, reload clears it, and local logout does not remotely revoke tokens. Cognito sign-in enables the protected `/admin/students` journey; the backend enforces access. The `NEW_PASSWORD_REQUIRED` challenge has [qualified manual acceptance](docs/p5-08-acceptance.md#p5-086--live-new_password_required-qualified-manual-acceptance) for the operator-executed scope. Phase 6 natural expiry and recovery are operator-reported; no renewal exchange was independently captured. Deployed clock rollback and BFCache restoration remain unverified. [CR-1 and A-05](docs/p6-acceptance.md#cr-1-and-a-05-release-gates) are not waived. Automated tests use synthetic fixtures and do not contact AWS.

### Public student registration & health

Registration needs only `NEXT_PUBLIC_API_BASE_URL`, not Cognito configuration. Without a valid API URL, the page shows an unavailable state and sends nothing; the playground still works.

- Name and group are trimmed and validated for UTF-16 length, unsupported Unicode, and meaningful visible content. The request also follows the backend’s serialized UTF-8 byte limit. Only those two fields are sent.
- A confirmed `201` displays the server’s receipt. Nothing is generated locally or silently reset.
- Registrations are not idempotent. Uncertain outcomes (including timeout, network errors, `429`, `5xx`, and invalid responses) are never retried automatically. Values remain editable; another submission requires explicit acknowledgement of the duplicate risk. Ask your teacher to check the roster first.
- **Check API status** performs one `getHealth()` / `GET /health` request per press. It never runs on mount, polls, or gates registration. A failed check is informational.
- The deployed CORS allowlist includes localhost and the approved Production origin. See the [Phase 6 HTTP results](docs/p6-acceptance.md#live-functional-acceptance) for the verified responses and the limits of browser and gateway-error evidence.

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
- [P5-09 acceptance and closeout](docs/p5-09-acceptance.md)
- [P5-07 acceptance and P5-08 handoff](docs/p5-07-acceptance.md)
- [Architecture decisions](docs/decisions.md)
- [Agent instructions](AGENTS.md)

## Deployment

[StructLab Production](https://struct-lab-playground.vercel.app) runs on Vercel Hobby with the existing AWS Free Plan integration. **Controlled deployment — SUCCESSFUL. Live functional acceptance — QUALIFIED PASS. Final production release — NOT AUTHORIZED.** The accepted Production deployment uses `f3c4ea8`; the newer repository baseline and post-PR #5 Preview are separate. The [P5-09 acceptance record](docs/p5-09-acceptance.md) records the deployed identity, operator-confirmed registration and listing, and remaining gates.

- Framework preset: Next.js
- Install command: `pnpm install --frozen-lockfile`
- Build command: `pnpm build`
- Node version: 24.x

The operator confirmed Node.js 24.x in the metadata of six deployed Vercel Functions. Direct build-time Node version evidence remains unverified.

See [deployment](docs/deployment.md) for project setup, previews, rollback, and troubleshooting.
