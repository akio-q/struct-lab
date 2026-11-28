import { defineConfig, devices } from "@playwright/test"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const configured = process.env.STRUCTLAB_TEST_BUILD_DIR
const unavailable = process.env.STRUCTLAB_NOENV_BUILD_DIR
if (!configured || !unavailable)
  throw new Error(
    "Production smoke requires explicit isolated configured and no-env build directories.",
  )
const guard = `--import=${pathToFileURL(resolve("tests/e2e/server-network-guard.mjs")).href}`

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["**/auth.production.spec.ts", "**/admin-students.production.spec.ts"],
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:3100",
    serviceWorkers: "block",
    trace: "off",
  },
  webServer: [
    {
      command: "pnpm start --port 3100",
      cwd: configured,
      url: "http://localhost:3100/login",
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NODE_OPTIONS: guard },
    },
    {
      command: "pnpm start --port 3101",
      cwd: unavailable,
      url: "http://localhost:3101/login",
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NODE_OPTIONS: guard },
    },
  ],
})
