import { defineConfig, devices } from "@playwright/test"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const baseURL = "http://localhost:3100"
const configured = process.env.STRUCTLAB_TEST_BUILD_DIR
if (!configured)
  throw new Error("BFCache diagnostics require an isolated synthetic-config production build.")

/** Diagnostic only: removes Playwright's BFCache-disabling Chromium switch. */
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/auth.bfcache.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    // The default headless shell disables BFCache for the embedder delegate
    // (`BackForwardCacheDisabledForDelegate`). The full Chromium binary supports
    // native restoration in both headed and new-headless modes.
    channel: "chromium",
    baseURL,
    serviceWorkers: "block",
    trace: "off",
    launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
  },
  webServer: {
    command: "pnpm start --port 3100",
    cwd: configured,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_API_BASE_URL: baseURL,
      NEXT_PUBLIC_COGNITO_REGION: "eu-north-1",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "eu-north-1_TEST123",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "syntheticClient123",
      NODE_OPTIONS: `--import=${pathToFileURL(resolve("tests/e2e/server-network-guard.mjs")).href}`,
    },
  },
})
