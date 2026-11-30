import { defineConfig, devices } from "@playwright/test"
import production from "./playwright.production.config"

// P5-08.4b.3 targeted production smoke, not full production or browser acceptance.
// Inherits the isolated configured/no-env servers, the AWS-denying server preload,
// fresh-server policy, synthetic guards, blocked service workers and disabled traces.
const smokeTitles = [
  "production login loads the SDK only after explicit sign-in and keeps server HTML/RSC neutral",
  "production admin document is neutral and real prefetch/RSC traffic stays application",
  "production admin hydration exposes no development indicator",
  "renders safe unavailable login while public routes still work",
  "admin listing is unavailable without protected requests or persistence",
  "successful registration renders the server receipt and trims input",
  "403 suppresses records, count and pagination, never refreshes, and signs out to a fresh login",
]

const escapeTitle = (title: string) => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export default defineConfig({
  ...production,
  testMatch: [
    "**/auth.production.spec.ts",
    "**/admin-students.production.spec.ts",
    "**/admin-students.spec.ts",
    "**/registration.production.spec.ts",
  ],
  grep: smokeTitles.map((title) => new RegExp(`(?:^| )${escapeTitle(title)}$`)),
  fullyParallel: false,
  forbidOnly: true,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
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
