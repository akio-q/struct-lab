import type { BrowserContext, Page, TestInfo } from "@playwright/test"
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
import { mockAdminStudents, student, studentsPage } from "./admin-support"

const PLAYGROUND_DESTINATION = "/?synthetic-bfcache=1"
const ADMIN_DESTINATION = "/?synthetic-bfcache=admin"
const CURSOR_TWO = "opaque +/= &cursor"
const PAGE_ONE = Array.from({ length: 20 }, (_, index) => student(index + 1))

type LifecycleEvent = { type: string; persisted: boolean }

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

/** Read-only Chromium diagnostics for a traversal that did not use BFCache. */
async function observeNotRestoredExplanations(context: BrowserContext, page: Page) {
  const session = await context.newCDPSession(page)
  await session.send("Page.enable")
  const explanations: unknown[] = []
  session.on("Page.backForwardCacheNotUsed", (event) => {
    explanations.push({
      notRestoredExplanations: event.notRestoredExplanations,
      notRestoredExplanationsTree: event.notRestoredExplanationsTree,
    })
  })
  return explanations
}

async function documentIdentity(page: Page): Promise<string> {
  return page.evaluate(() => Reflect.get(window, "__bfcacheDocument") as string)
}

/** Real full-document departure; the destination marker proves the document changed. */
async function leaveDocument(page: Page, destination: string) {
  await page.evaluate((target) => location.assign(target), destination)
  await expect(page.getByTestId("array-canvas").first()).toBeVisible()
}

export interface RestorationEvidence {
  readonly status: "PASS" | "NOT VERIFIED"
  readonly url: string
  readonly documentId: string
  readonly sameDocument: boolean
  readonly persisted: boolean
  readonly events: LifecycleEvent[]
  readonly notRestoredReasons: unknown
  readonly notRestoredExplanations: unknown[]
}

/**
 * Native browser Back. `commit` is the supported synchronization for a
 * BFCache-served traversal, which never fires another `load`; restoration is
 * then established only by the native `pageshow.persisted` event and the
 * original document identity captured before departure.
 */
async function restoreDocument(
  page: Page,
  originalDocumentId: string,
  notRestoredExplanations: unknown[],
): Promise<RestorationEvidence> {
  await page.goBack({ waitUntil: "commit" })
  // Bounded, event-aware settle. The event is observed, never synthesized.
  await page.waitForFunction(
    () => {
      const events = Reflect.get(window, "__bfcacheEvents")
      return Array.isArray(events) && events.some((event) => event.type === "pageshow")
    },
    undefined,
    { timeout: 10_000 },
  )
  const observed = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0] ?? {}
    const reasons = Reflect.get(entry, "notRestoredReasons")
    return {
      url: location.href,
      documentId: Reflect.get(window, "__bfcacheDocument") as string,
      events: Reflect.get(window, "__bfcacheEvents") as LifecycleEvent[],
      notRestoredReasons: reasons ? JSON.parse(JSON.stringify(reasons)) : null,
    }
  })
  const sameDocument = observed.documentId === originalDocumentId
  const persisted =
    sameDocument &&
    observed.events.some((event) => event.type === "pageshow" && event.persisted === true)
  return {
    status: persisted ? "PASS" : "NOT VERIFIED",
    ...observed,
    sameDocument,
    persisted,
    notRestoredExplanations,
  }
}

async function recordEvidence(
  testInfo: TestInfo,
  name: string,
  evidence: RestorationEvidence,
  extra: Record<string, unknown> = {},
) {
  const body = JSON.stringify({ scenario: name, ...evidence, ...extra }, null, 2)
  const path = testInfo.outputPath(`${name}.json`)
  await writeFile(path, body)
  await testInfo.attach(name, { path, contentType: "application/json" })
}

async function signInAndOpenListing(page: Page, context: BrowserContext, baseURL: string) {
  const tokens = syntheticTokens()
  const wire = await mockCognito(context, baseURL)
  wire.signIn({ AuthenticationResult: tokens })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  return { wire, tokens }
}

/** Restored protected document must expose no signed-in or listing-derived state. */
async function expectRetiredListing(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Sign Out", exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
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
    const explanations = await observeNotRestoredExplanations(context, page)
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
    const documentId = await documentIdentity(page)

    await leaveDocument(page, PLAYGROUND_DESTINATION)
    const evidence = await restoreDocument(page, documentId, explanations)

    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
    await expect(page.getByLabel("Email address", { exact: true })).toHaveValue("")
    await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toHaveCount(0)
    await assertStorageIsolation(page)
    wire.assertComplete()

    await recordEvidence(testInfo, state, evidence, {
      preNavigationState: state === "authenticated" ? "signed-in" : "filled sign-in form",
      engine: "chromium",
      mode: "headless",
    })
    test.skip(
      !evidence.persisted,
      "NOT VERIFIED: no native pageshow.persisted === true; see attached evidence",
    )
  })
}

test("pending obsolete authentication stays retired across real document history", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const wire = await mockCognito(context, baseURL!)
  const explanations = await observeNotRestoredExplanations(context, page)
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
  const documentId = await documentIdentity(page)

  // Release only after pagehide has retired the runtime, before history restoration.
  await leaveDocument(page, PLAYGROUND_DESTINATION)
  release()
  const evidence = await restoreDocument(page, documentId, explanations)

  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toHaveCount(0)
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await expect(page.getByLabel("Email address", { exact: true })).toHaveValue("")
  await assertStorageIsolation(page)
  wire.assertComplete()

  await recordEvidence(testInfo, "pending-authentication", evidence, {
    preNavigationState: "verifier response delayed until after departure",
    engine: "chromium",
    mode: "headless",
  })
  test.skip(
    !evidence.persisted,
    "NOT VERIFIED: no native pageshow.persisted === true; see attached evidence",
  )
})

test("actual BFCache restoration of a loaded protected listing revives no rows or cursor action", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({ cursor: null, body: studentsPage(PAGE_ONE, CURSOR_TWO) })
  const explanations = await observeNotRestoredExplanations(context, page)
  const { wire } = await signInAndOpenListing(page, context, baseURL!)

  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(PAGE_ONE[19].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toBeVisible()
  const requestsBeforeDeparture = api.requests.length
  const documentId = await documentIdentity(page)

  await leaveDocument(page, ADMIN_DESTINATION)
  const evidence = await restoreDocument(page, documentId, explanations)
  await recordEvidence(testInfo, "admin-listing-loaded", evidence, {
    preNavigationState: "20 synthetic rows with a next-page cursor",
    requestsBeforeDeparture,
  })

  await expectRetiredListing(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toHaveCount(0)
  // The retired cursor action and any delayed publication must stay inert.
  await page.waitForTimeout(1500)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toHaveCount(0)
  expect(api.requests.length).toBe(requestsBeforeDeparture)
  await assertStorageIsolation(page)
  wire.assertComplete()
  api.assertComplete()
  test.skip(
    !evidence.persisted,
    "NOT VERIFIED: no native pageshow.persisted === true; see attached evidence",
  )
})

test("actual BFCache restoration with a pending listing operation publishes no obsolete rows", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const api = await mockAdminStudents(page, baseURL!)
  const pendingRows = [student(21, { fullName: "Pending Incremental Student" })]
  api.expect({ cursor: null, body: studentsPage(PAGE_ONE, CURSOR_TWO) })
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({ cursor: CURSOR_TWO, hold, body: studentsPage(pendingRows, null) })
  const explanations = await observeNotRestoredExplanations(context, page)
  const { wire } = await signInAndOpenListing(page, context, baseURL!)

  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()
  const requestsBeforeDeparture = api.requests.length
  const documentId = await documentIdentity(page)

  await leaveDocument(page, ADMIN_DESTINATION)
  const evidence = await restoreDocument(page, documentId, explanations)
  await recordEvidence(testInfo, "admin-listing-pending", evidence, {
    preNavigationState: "second-page request held open at departure",
    requestsBeforeDeparture,
  })

  release()
  await page.waitForTimeout(1500)
  await expectRetiredListing(page)
  await expect(page.getByText(pendingRows[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toHaveCount(0)
  expect(api.requests.length).toBe(requestsBeforeDeparture)
  await assertStorageIsolation(page)
  wire.assertComplete()
  api.assertComplete()
  test.skip(
    !evidence.persisted,
    "NOT VERIFIED: no native pageshow.persisted === true; see attached evidence",
  )
})

test("actual BFCache restoration retires an active retry wait without an automatic request", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({ cursor: null, status: 503 })
  const explanations = await observeNotRestoredExplanations(context, page)
  const { wire } = await signInAndOpenListing(page, context, baseURL!)

  await expect(page.getByText(/Retry will become available after the required wait/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  const requestsBeforeDeparture = api.requests.length
  expect(requestsBeforeDeparture).toBe(1)
  const documentId = await documentIdentity(page)

  await leaveDocument(page, ADMIN_DESTINATION)
  const evidence = await restoreDocument(page, documentId, explanations)
  await recordEvidence(testInfo, "admin-listing-retry-wait", evidence, {
    preNavigationState: "A-05 backoff wait active after one transient 503",
    requestsBeforeDeparture,
    observedRetryWaitMs: 2500,
  })

  // Longest first-attempt local wait is 1,000 ms plus at most 250 ms jitter and
  // one event-loop turn; 2,500 ms proves the original wait has genuinely elapsed.
  await page.waitForTimeout(2500)
  await expectRetiredListing(page)
  expect(api.requests.length).toBe(requestsBeforeDeparture)
  await assertStorageIsolation(page)
  wire.assertComplete()
  api.assertComplete()
  test.skip(
    !evidence.persisted,
    "NOT VERIFIED: no native pageshow.persisted === true; see attached evidence",
  )
})
