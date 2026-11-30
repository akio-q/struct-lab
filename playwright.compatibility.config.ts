import { defineConfig, devices } from "@playwright/test"
import development from "./playwright.config"

// P5-08.4b: targeted synthetic development smoke, not full browser acceptance.
const smokeTitles = [
  "homepage loads",
  "array operations update the canvas and trace",
  "successful registration renders the server receipt and trims input",
  "real SDK SRP sign-in, neutral confirmation and immediate local sign-out",
  "real NEW_PASSWORD_REQUIRED submits only missing normalized attributes",
  "client navigation preserves authentication, while hard reload starts anonymous",
  "anonymous document navigation renders a neutral shell without a protected request",
  "authenticated View Students loads exactly one first page with a synthetic bearer and limit 20",
  "Load More forwards the exact opaque cursor, appends rows and stops at the terminal page",
  "Retry-After holds Retry until the controller's wait elapses, then the retry succeeds",
  "exhausted retries wait out the final floor, then Refresh restarts page one",
  "403 suppresses records, count and pagination, never refreshes, and signs out to a fresh login",
  "401 renewal hides records during refresh and resumes the replayed page",
  "expired local session requires explicit Retry Renewal and then loads page one",
  "local sign-out suppresses records immediately and a late incremental response cannot restore them",
]

export default defineConfig({
  ...development,
  testMatch: [
    "**/smoke.spec.ts",
    "**/core-operations.spec.ts",
    "**/registration.spec.ts",
    "**/auth.spec.ts",
    "**/admin-students.spec.ts",
  ],
  grep: smokeTitles.map(
    (title) => new RegExp(`(?:^| )${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
  ),
  fullyParallel: false,
  forbidOnly: true,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/p5084b-compatibility",
  // Inherit the fresh synthetic server, AWS preload, traces off and SW blocking.
  projects: [
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"], browserName: "firefox" },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], browserName: "webkit" },
    },
  ],
})
