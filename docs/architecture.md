# StructLab Architecture

StructLab is an interactive visual playground for fundamental data structures. The first release covers five structures:

- Array
- Stack
- Queue
- Deque
- Doubly linked list

The application is designed as a single-page interactive canvas with modular structure modules that can later be reused on standalone pages.

## Product constraints

- Next.js App Router
- TypeScript
- Tailwind CSS
- shadcn/ui
- Framer Motion
- lucide-react
- Dark-mode first
- Vercel deployment
- No backend for v1

## Core architecture

### Single-page canvas

The `/` route hosts all five structure views. The active structure is selected through the header tabs and synchronized with the URL:

```text
/?structure=array
/?structure=stack
/?structure=queue
/?structure=deque
/?structure=linked-list
```

The URL update uses `window.history.replaceState`, which Next.js integrates with `useSearchParams`. This avoids a full page reload and keeps the playground interactive.

Invalid structure values fall back to `array`.

### Persistent panels

All five structure views are mounted once. Only the active panel participates in layout and accessibility:

- Active panel: visible, in flow, focusable
- Inactive panels: absolutely positioned, transparent, `pointer-events-none`, `inert`, and `aria-hidden`

This preserves each structure's state when switching tabs without introducing a global state library. Playback in inactive panels must be paused.

### Modular structure modules

Each structure is self-contained under `src/components/structures/<name>/` and exports three layers:

1. **Engine** — headless state, operations, trace generation
2. **Canvas** — pure visualization
3. **View** — full experience including controls and inspector

The top-level view files (`src/components/structures/array-view.tsx`, etc.) compose these layers. Future routes such as `/challenges` or `/cheatsheet` can import a full view or only a canvas and engine.

### Trace-based state

Every operation produces a sequence of immutable frames. A frame contains:

- The complete structure snapshot
- Operation name
- Step/phase label
- Human-readable detail
- Complexity metadata
- Visual highlights
- Feedback state (`neutral`, `success`, `warning`, `error`)

The stepper moves through frames. This gives one consistent model for:

- Step forward/back
- Play/pause
- Operation logs
- Complexity badges
- Intermediate animations
- Reset and replay

When an operation runs from an earlier frame, future frames are discarded before the new frames are appended.

## Teacher sign-in boundary (P5-05)

**P5-06.5c-F2 narrow clarification (historical implementation checkpoint):** internal listing lifetimes capture one runtime-owned opaque
Protected Data Invalidation Epoch, generalizing F1's marker. It changes before accepted recoverable
refresh failure or observed renewable local expiry publishes and never resets after recovery.
Generation still identifies authentication retirement; revision still identifies credential replacement.
The nonterminal boundary instead retires old listing operations,
tickets and controller pages without disposing the renewable session. Existing notifications and
point-of-use checks observe it independently of sanitized snapshots; controller clearing precedes
old abort callbacks. No UI/public-hook/SDK/transport architecture changes. See the
[ADR-009 clarification](decisions.md#p5-065c-f1-clarification-durable-recovery-failure-boundary--2026-11-29)
and historical [F1 evidence](p5-06-5c-f1.md). The [F2 clarification/evidence](p5-06-5c-f2.md) records
centralized once-per-current-credential expiry across timer, point-of-use and new renewal entry,
including delayed timers. Benign refreshes and valid flights crossing old-token expiration remain
distinct. The later independent P5-06.5d review found **CR-1**: after observed local expiry,
backward wall-clock adjustment can make the same client credential identity appear usable again.
The shipped listing gate still requires explicit renewal and server JWT expiry remains authoritative;
this source-level limitation is **unresolved** and operator-deferred to P5-08 as a mandatory
production release gate. See the [P5-06 acceptance record](p5-06-acceptance.md).

P5-05 is **COMPLETE WITH APPROVED VERIFICATION DEFERRALS**; its [historical acceptance record](p5-05-acceptance.md) preserves the original sign-in evidence and gates. P5-06 protected HTTP integration, admin listing UI and audit hardening are implemented, with qualified operator-reported manual acceptance of teacher listing and renewal on 2026-11-29. Live multiple-page pagination and independent capture of offline failure traffic remain unverified. P5-07 is the next development stage. The [P5-06 acceptance record](p5-06-acceptance.md) is authoritative for current status; production release is not authorized.

`/login` adds a public static server page with route metadata and a small client authentication flow. Its server/hydration shell contains no credential form; browser-only configuration validation and the existing sanitized `useAuth()` hook enable the form after hydration. Authentication is not initialized by the root layout, playground or registration. Transient form inputs never enter server props/RSC, URLs or persistent application storage. Client navigation preserves the private document session; reload clears it. Login UI does not authorize teacher access or fetch protected records; its **View Students** link is not an authorization gate. See [the authentication boundary](../src/lib/auth/README.md) for lifecycle, recovery and test contracts. Protected listing and HTTP replay are implemented as separate P5-06 boundaries.

## Internal protected listing boundary (P5-06.2)

`src/lib/api/authenticated-students.ts` connects private runtime credential capabilities to the
existing single-request `listStudents` transport. Browser-only execution, bounded 401 replay,
conditional authorization invalidation, cancellation/deadline guards and opaque publication
tickets stay outside React and the generic client. See the [internal adapter contract](../src/lib/api/README.md)
for P5-06.3's mandatory synchronous publication check and data-clearing obligations. No listing
controller, hook, `/admin/students` page or login-navigation change was included in the P5-06.2 checkpoint; later P5-06 work added those consumers.

## Route-scoped student listing (P5-06.3)

`src/lib/students/listing-controller.ts` owns memory-only records/cursor pagination through a pure
external-store factory and explicit browser activation. `useStudentListing()` exposes only immutable
view snapshots and stable void actions using `useSyncExternalStore`; a post-hydration activation
owns the one-shot initial load. Runtime invalidation clears data synchronously before old transport
abort, and publication tickets are validated immediately before synchronous store commits.
The [P5-06.4 consumer contract](../src/lib/students/README.md) documents Strict Mode ownership,
explicit recovery, render gating, duplicate-ID row keys and pagination. The auth runtime,
authenticated adapter and generic transport were unchanged in P5-06.3.

## Protected student listing UI (P5-06.4)

`/admin/students` is a static, account-independent server shell with neutral metadata; it never
receives records, cursors, tickets or private runtime state. One hydrated client subtree owns the
single `useStudentListing()` controller and subscribes to sanitized `useAuth()` only for local
sign-out. No effect generates requests: `idle` plus usable authentication offers an explicit
**Load Students** action, while activation owns only the guarded one-shot initial attempt. Rows,
loaded-count and pagination render only for `ready`, `loading-more`, `empty`, `empty-more` and
`error`; renewal, recovery, forbidden, expired and unauthenticated states suppress all protected
content. The login panel exposes a fixed **View Students** link for every authenticated session,
regardless of `teacherHint`; the backend alone authorizes the listing. A forbidden session offers
immediate local sign-out followed by the normal `/login` sign-in path. The table is a focusable,
labelled scroll region with scoped headers, escaped text, `Intl` dates, polite status updates and
reduced-motion-safe loading indicators. Document, RSC and production prefetch traffic stay
application requests; only same-origin API-shaped requests reach the protected endpoint.

## Planned folder structure

```text
src/
├─ app/
│  ├─ layout.tsx
│  ├─ page.tsx
│  └─ globals.css
├─ components/
│  ├─ ui/                         # shadcn/ui primitives
│  ├─ providers/
│  │  └─ app-providers.tsx
│  ├─ shell/
│  │  ├─ app-header.tsx
│  │  ├─ structure-tabs.tsx
│  │  ├─ structure-renderer.tsx
│  │  ├─ playground-page.tsx
│  │  └─ playground-skeleton.tsx
│  └─ structures/
│     ├─ array-view.tsx
│     ├─ stack-view.tsx
│     ├─ queue-view.tsx
│     ├─ deque-view.tsx
│     ├─ linked-list-view.tsx
│     ├─ shared/
│     │  ├─ inspector-dock.tsx
│     │  ├─ complexity-badge.tsx
│     │  ├─ playback-controls.tsx
│     │  ├─ pointer-inspector.tsx
│     │  ├─ step-log.tsx
│     │  ├─ stage-frame.tsx
│     │  └─ operation-toolbar.tsx
│     ├─ array/
│     ├─ stack/
│     ├─ queue/
│     ├─ deque/
│     └─ linked-list/
├─ hooks/
│  ├─ use-structure-route.ts
│  ├─ use-trace-player.ts
│  └─ use-keyboard-shortcuts.ts
└─ lib/
   ├─ structures/
   │  ├─ registry.ts
   │  ├─ types.ts
   │  ├─ complexity.ts
   │  └─ trace.ts
   ├─ site.ts
   └─ utils.ts
```

## Shared state types

```ts
export type StructureId = "array" | "stack" | "queue" | "deque" | "linked-list"

export type ComplexityClass = "O(1)" | "O(n)"
export type PlaybackStatus = "idle" | "playing" | "paused"
export type Speed = 0.5 | 1 | 1.5 | 2

export interface Complexity {
  time: ComplexityClass
  space: ComplexityClass
  note: string
}

export type Feedback = "neutral" | "success" | "warning" | "error"

export interface Highlight {
  target: "item" | "slot" | "node" | "edge" | "pointer"
  id: string
  role: "active" | "source" | "target" | "insert" | "remove" | "pointer"
}

export interface TraceFrame<S> {
  id: string
  state: S
  operation: string
  phase: string
  detail: string
  complexity: Complexity
  highlights: Highlight[]
  feedback: Feedback
}

export interface Trace<S> {
  frames: TraceFrame<S>[]
  cursor: number
}
```

The trace player owns playback status, speed, cursor movement, reset, and automatic pause when a panel becomes inactive.

Keyboard shortcuts apply only to the active panel and never while an editable control has focus. Space toggles play/pause, the left and right arrows step backward and forward, Home resets the trace, and `[` / `]` change playback speed.

## Structure models

### Array

- Items are stored in visual order with stable IDs
- `capacity` may exceed `items.length`
- Static mode uses a fixed capacity
- Dynamic mode doubles capacity on overflow
- Random access is O(1)
- Insert/remove and reallocation are O(n)
- Space is O(n)

### Stack

- LIFO chamber
- Top is derived from `items.length - 1`
- Overflow when full
- Underflow when empty
- Push/pop/peek are O(1)
- Space is O(n)

### Queue

- FIFO horizontal pipeline
- Head is the first item; tail is the last item
- Enqueue/dequeue are O(1) conceptually
- Rail recentering is presentational and must not be described as element shifting
- Space is O(n)

### Deque

- Double-ended pipeline
- Front is the first item; back is the last item
- Push/pop at both ends are O(1)
- Space is O(n)

### Doubly linked list

Each node contains:

- Stable ID
- Value
- Pseudo-memory address
- `prevId`
- `nextId`

The list also tracks:

- Visual order
- Head and tail
- Next address counter
- Derived integrity state (`ok`, `broken`, or `cycle`)

Complexity:

- Prepend/append: O(1)
- Insert/remove at a known node: O(1)
- Search/traversal: O(n)
- Space: O(n)

## Visual system

- Background: `#08090A`
- Panels: `#0E0F11`
- Borders: `#1F2023`
- Text: `#EDEDEF`
- Muted text: `#8A8F98`
- Accent: violet `#A78BFA`
- Pointer tags: amber `#FBBF24`
- Error/removal: rose `#FB7185`
- Success: emerald `#34D399`
- UI font: Geist Sans
- Data font: Fira Code
- Radius: 12–16px
- Motion: spring transitions, 160–320ms
- Reduced motion: opacity-only transitions

## Inspector dock

Desktop layout uses a right-side inspector. Below `lg`, the inspector stacks under the canvas with a visible `Inspector` heading, and playback controls become a fixed bottom dock with safe-area padding. The page reserves bottom space so the dock never covers the last inspector card.

Sections:

1. Current operation and step
2. Time/space complexity
3. Pointer/state inspector
4. Step log
5. Playback controls

## Responsive behavior

- Canvas strips scroll horizontally with contained overscroll and a labelled, focusable region.
- Touch targets are at least 44px on coarse pointers; desktop keeps its compact controls.
- Hidden panels clip their content so off-screen structures cannot extend the page height.
- Checked at 360, 768, 1024, and 1440 widths.

## Animation strategy

- Stable IDs drive Framer `layout` animations
- `AnimatePresence` handles insertion/removal
- `layoutId` values are namespaced per structure
- DLL SVG links are measured from DOM node rectangles
- DLL link paths are recomputed during layout transitions
- New links draw with `pathLength`
- Removed links retract with `pathLength: 0`
- Hidden panels pause playback and do not run animation loops

For the array canvas, the existing `AnimatePresence initial={false}` boundary includes both slot backgrounds and items. On server render and first client hydration this suppresses the decorative initial slot fade/scale entrance, avoiding a reduced-motion preference mismatch; subsequent slot/item entrances, item layout and exits remain subject to the existing motion preference. Slots use `slot-N` keys, distinct from stable `array-item-N` item IDs. Capacity grows during dynamic overflow and can decrease visually when stepping or resetting backward across growth, not through a separate shrink operation. The shared presence boundary can briefly retain exiting slot backgrounds until an exiting item completes; P5-07 operator inspection reported no noticeable defect, and the behavior remains. See [P5-07 acceptance](p5-07-acceptance.md).

## Performance

- `MotionProvider` wraps the app in `LazyMotion` with `strict` and loads the `domMax` feature bundle asynchronously, so layout and animation features stay off the critical path.
- All animated nodes use `m` rather than `motion`; `domMax` is required for `layout` and shared `layoutId` transitions.
- The five structure canvases are memoized. The linked-list view keeps its canvas callbacks stable with `useCallback`.
- Every canvas root exposes a stable `data-testid` (`array-canvas`, `stack-canvas`, `queue-canvas`, `deque-canvas`, `linked-list-canvas`).

Bundle review with `next analyze` (baseline → after):

| Metric                            | Baseline | After    |
| --------------------------------- | -------- | -------- |
| Largest client chunk              | 292.1 KB | 171.9 KB |
| Critical-path JS for `/`          | 737.5 KB | 647.9 KB |
| Deferred motion feature chunk     | —        | 102.4 KB |
| Total route JS including deferred | 737.5 KB | 750.3 KB |

The critical path shrinks by about 90 KB while the complete route payload grows by roughly 13 KB (1.7%), because the full layout feature set is now available after hydration instead of up front.

## Accessibility

- Tabs use `role="tablist"` and arrow-key navigation
- Inactive panels are `inert` and `aria-hidden`
- The skip link targets a focusable `main` landmark named by the page heading
- Current frame changes are announced through one polite live region per structure
- Canvas regions expose accessible labels and are keyboard-focusable when scrollable
- Icon-only buttons have accessible labels and tooltips
- Color is never the only status indicator
- `prefers-reduced-motion` disables autoplay and collapses Framer transitions to zero duration

## Quality gates

Before committing:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
```

Before phase checkpoints and releases:

```powershell
pnpm test:e2e
pnpm build
```

CI lives in `.github/workflows/ci.yml`. It runs on every pull request targeting `main` and every push to `main`, and its **Quality gate** job runs lint, typecheck, unit tests, formatting, and the production build.

`pnpm typecheck` runs `next typegen` before `tsc --noEmit`, so generated route types exist on a fresh checkout and in CI.

## Deployment

The app targets Vercel. The prerendered public playground works without AWS integration configuration. Functional registration requires the public API URL; Cognito sign-in requires its public identifiers. These build-time values are not secrets. Production environment setup and acceptance remain P5-09 work.

- Framework preset: Next.js
- Install command: `pnpm install --frozen-lockfile`
- Build command: `pnpm build`
- Node version: 24.x
- `packageManager` pins pnpm 11.14.0

The supported frontend major is Node.js 24.x across local development, CI and future Vercel deployments; the currently verified local version is 24.18.0. The separate backend AWS Lambda runtime remains `nodejs22.x`. [ADR-010](decisions.md#adr-010-frontend-nodejs-24-runtime-standardization) supersedes the unperformed frontend Node 22 verification checkpoint, not live refresh/password-challenge, remaining cross-browser/CORS verification or P5-09 deployment acceptance. Actual Chromium BFCache is accepted for six local synthetic scenarios only; Firefox, WebKit, deployed browsers and real devices remain unverified, as recorded in the [P5-08 acceptance record](p5-08-acceptance.md). GitHub Actions execution under Node 24 is now verified by operator evidence (24.22.3, Quality gate PASS, `main` workflow #9 SUCCESS), but the actual deployed Vercel Node 24 runtime remains unverified (P5-09).

`main` normally deploys to production and every other branch produces a preview deployment, but as of 2026-11-30 the Vercel Ignored Build Step skips production builds, so merges to `main` currently produce canceled production deployments. CI verifies code quality but never deploys. See [Deployment](deployment.md) for setup, previews, rollback, and troubleshooting.
