import { defineConfig, devices } from "@playwright/test"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const baseURL = "http://localhost:3000"

export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: "**/*.production.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    // A-02: Playwright traces can retain synthetic bearer/refresh tokens and
    // authentication request bodies. Keep automatic trace capture disabled;
    // retries, guards, service-worker blocking and reporters are unchanged.
    trace: "off",
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "pnpm dev",
    url: baseURL,
    // Never reuse a developer server that may have live API configuration.
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      // Registration E2E tests mock same-origin `/students` and `/health`
      // requests with page.route(). This guarantees the suite never needs a
      // committed env file. The automatic fixture blocks unexpected requests.
      NEXT_PUBLIC_API_BASE_URL: baseURL,
      // Explicitly synthetic: never inherit the developer's .env.local identifiers.
      NEXT_PUBLIC_COGNITO_REGION: "eu-north-1",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "eu-north-1_TEST123",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "syntheticClient123",
      NODE_OPTIONS: `--import=${pathToFileURL(resolve("tests/e2e/server-network-guard.mjs")).href}`,
    },
  },
})
