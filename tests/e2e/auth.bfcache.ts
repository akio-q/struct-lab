import type { Page, TestInfo } from "@playwright/test"
import { writeFile } from "node:fs/promises"
import { test, expect } from "./fixtures"
import {
  assertStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  srpChallenge,
  syntheticTokens,
} from "./auth-support"

async function installLifecycleProbe(page: Page) {
  await page.addInitScript(() => {
    const events: { type: string; persisted: boolean }[] = []
    Reflect.set(window, "__bfcacheDocument", crypto.randomUUID())
    Reflect.set(window, "__bfcacheEvents", events)
    for (const type of ["pageshow", "pagehide"])
      window.addEventListener(type, (event) =>
        events.push({ type, persisted: (event as PageTransitionEvent).persisted }),
      )
  })
}

async function returnAndInspect(page: Page, documentId: string, testInfo: TestInfo) {
  await page.evaluate(() => location.assign(new URL("/?synthetic-bfcache=1", location.origin).href))
  await expect(
    page.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await expect(page.getByLabel("Email address", { exact: true })).toHaveValue("")
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toHaveCount(0)
  await assertStorageIsolation(page)
  const evidence = await page.evaluate(() => {
    const reasons = Reflect.get(
      performance.getEntriesByType("navigation")[0] ?? {},
      "notRestoredReasons",
    )
    return {
      documentId: Reflect.get(window, "__bfcacheDocument") as string,
      events: Reflect.get(window, "__bfcacheEvents") as { type: string; persisted: boolean }[],
      notRestoredReasons: reasons ? JSON.parse(JSON.stringify(reasons)) : null,
    }
  })
  const persisted =
    evidence.documentId === documentId &&
    evidence.events.some((event) => event.type === "pageshow" && event.persisted)
  const evidencePath = testInfo.outputPath("actual-bfcache-evidence.json")
  await writeFile(
    evidencePath,
    JSON.stringify({ status: persisted ? "PASS" : "NOT VERIFIED", ...evidence }, null, 2),
  )
  await testInfo.attach("actual-bfcache-evidence", {
    path: evidencePath,
    contentType: "application/json",
  })
  return persisted
}

test.beforeEach(async ({ context, page }) => {
  await installStorageAudit(context)
  await installLifecycleProbe(page)
})

test.beforeAll(async ({ browser }) => {
  console.log(`BFCache diagnostic Chromium ${browser.version()}`)
})

for (const state of ["authenticated", "sensitive-inputs"] as const) {
  test(`actual BFCache restoration from ${state} cannot revive a session or input`, async ({
    page,
    context,
    baseURL,
  }, testInfo) => {
    const wire = await mockCognito(context, baseURL!)
    if (state === "authenticated") wire.signIn()
    page.on("dialog", (dialog) => {
      void dialog.accept()
    })
    await page.goto("/login")
    await fillSignIn(page)
    if (state === "authenticated") {
      await page.getByRole("button", { name: "Sign In", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
    }
    const documentId = await page.evaluate(() => Reflect.get(window, "__bfcacheDocument") as string)
    const persisted = await returnAndInspect(page, documentId, testInfo)
    wire.assertComplete()
    test.skip(
      !persisted,
      "NOT VERIFIED: no pageshow.persisted === true; see actual-bfcache-evidence",
    )
  })
}

test("pending obsolete authentication stays retired across real document history", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const wire = await mockCognito(context, baseURL!)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  wire.enqueue("InitiateAuth:USER_SRP_AUTH", srpChallenge())
  wire.enqueue("RespondToAuthChallenge:PASSWORD_VERIFIER", async () => {
    await delayed
    return { body: { AuthenticationResult: syntheticTokens() } }
  })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect.poll(() => wire.operations.length).toBe(2)
  const documentId = await page.evaluate(() => Reflect.get(window, "__bfcacheDocument") as string)
  // Release only after pagehide has retired the runtime, before history restoration.
  const left = page.waitForURL("**/?synthetic-bfcache=1")
  const restoration = returnAndInspect(page, documentId, testInfo)
  await left
  release()
  const persisted = await restoration
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toHaveCount(0)
  wire.assertComplete()
  test.skip(!persisted, "NOT VERIFIED: pending transport prevented actual BFCache; see evidence")
})
