import { defineConfig, devices } from "@playwright/test"

const baseURL = "http://localhost:3000"

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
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
      NEXT_PUBLIC_COGNITO_REGION: "",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "",
    },
  },
})
