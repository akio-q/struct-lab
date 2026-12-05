import { test, expect } from "./fixtures"
import {
  assertStorageIsolation,
  assertContextStorageIsolation,
  captureStorageBaseline,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  passwordChallenge,
  srpChallenge,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "./auth-support"
import { structurePanel } from "./helpers"

test.beforeEach(async ({ context }) => {
  await installStorageAudit(context)
})

test.afterEach(async ({ context }) => {
  await assertContextStorageIsolation(context)
})

test("real SDK SRP sign-in, neutral confirmation and immediate local sign-out", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.signIn()
  await page.goto("/login")
  await expect(page).toHaveTitle("Teacher sign-in · StructLab")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  expect(wire.operations).toEqual([
    "InitiateAuth:USER_SRP_AUTH",
    "RespondToAuthChallenge:PASSWORD_VERIFIER",
  ])
  await assertStorageIsolation(page)
  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("generic service failure clears the password and never automatically retries", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.enqueue(
    "InitiateAuth:USER_SRP_AUTH",
    { __type: "NotAuthorizedException", message: "Synthetic private response" },
    400,
  )
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByText("Sign-in could not be completed.", { exact: true })).toBeVisible()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await expect(page.getByText("Synthetic private response")).toHaveCount(0)
  expect(wire.operations).toHaveLength(1)
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("real NEW_PASSWORD_REQUIRED submits only missing normalized attributes", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.signIn(passwordChallenge(["email", "name", "phone_number"], { email: SYNTHETIC_EMAIL }))
  wire.enqueue(
    "RespondToAuthChallenge:NEW_PASSWORD_REQUIRED",
    { AuthenticationResult: syntheticTokens() },
    200,
    (body) => {
      expect(Object.keys(body.ChallengeResponses ?? {}).sort()).toEqual([
        "NEW_PASSWORD",
        "USERNAME",
        "userAttributes.name",
        "userAttributes.phone_number",
      ])
      expect(body.ChallengeResponses?.NEW_PASSWORD === SYNTHETIC_PASSWORD).toBe(true)
      expect(body.ChallengeResponses?.["userAttributes.name"] === "Synthetic Teacher").toBe(true)
      expect(body.Session === "synthetic-password-session").toBe(true)
    },
  )
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Set a New Password" })).toBeFocused()
  await assertStorageIsolation(page)
  await expect(page.getByLabel("Email", { exact: true })).toHaveCount(0)
  await page.getByLabel("New password", { exact: true }).fill(SYNTHETIC_PASSWORD)
  await page.getByLabel("Confirm new password", { exact: true }).fill(SYNTHETIC_PASSWORD)
  await page.getByLabel("Full name", { exact: true }).fill("Synthetic Teacher")
  await page.getByLabel("Phone number", { exact: true }).fill("+12025550123")
  await page.getByRole("button", { name: "Update Password", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("client navigation preserves authentication, while hard reload starts anonymous", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.signIn()
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  const documentId = await page.evaluate(() => {
    const id = crypto.randomUUID()
    Reflect.set(window, "__testDocument", id)
    return id
  })
  await page.getByRole("link", { name: "Back to playground", exact: true }).last().click()
  await expect(page.getByTestId("array-canvas")).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  expect((await page.evaluate(() => Reflect.get(window, "__testDocument"))) === documentId).toBe(
    true,
  )
  await page.reload()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("tabs in the same browser context do not share a session or logout", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.signIn()
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  const other = await context.newPage()
  await other.goto("/login")
  await expect(other.getByLabel("Password", { exact: true })).toHaveValue("")
  wire.signIn()
  await fillSignIn(other)
  await other.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(other.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(other.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await assertStorageIsolation(page)
  await assertStorageIsolation(other)
  await other.close()
  wire.assertComplete()
})

test("cancelling a delayed sign-in prevents late SDK success from restoring it", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  wire.enqueue("InitiateAuth:USER_SRP_AUTH", srpChallenge())
  wire.enqueue("RespondToAuthChallenge:PASSWORD_VERIFIER", async () => {
    await gate
    return { body: { AuthenticationResult: syntheticTokens() } }
  })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("button", { name: "Cancel Sign-In" })).toBeEnabled()
  await expect.poll(() => wire.operations.length).toBe(2)
  await page.getByRole("button", { name: "Cancel Sign-In" }).click()
  const delivered = page.waitForResponse(
    (response) =>
      response.url() === "https://cognito-idp.eu-north-1.amazonaws.com/" &&
      response.status() === 200,
  )
  release()
  await (await delivered).finished()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await expect(page.getByText("Sign-in could not be completed.", { exact: true })).toHaveCount(0)
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("cancelling delayed challenge completion cannot restore a session through late cache writes", async ({
  page,
  context,
  baseURL,
}) => {
  const wire = await mockCognito(context, baseURL!)
  wire.signIn(passwordChallenge([], {}))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let replied = false
  wire.enqueue("RespondToAuthChallenge:NEW_PASSWORD_REQUIRED", async () => {
    await gate
    replied = true
    return { body: { AuthenticationResult: syntheticTokens() } }
  })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await page.getByLabel("New password", { exact: true }).fill(SYNTHETIC_PASSWORD)
  await page.getByLabel("Confirm new password", { exact: true }).fill(SYNTHETIC_PASSWORD)
  await page.getByRole("button", { name: "Update Password", exact: true }).click()
  await expect(page.getByRole("button", { name: "Updating Password…", exact: true })).toBeDisabled()
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  const delivered = page.waitForResponse(
    (response) =>
      response.url() === "https://cognito-idp.eu-north-1.amazonaws.com/" &&
      response.status() === 200,
  )
  release()
  await (await delivered).finished()
  await expect.poll(() => replied).toBe(true)
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toHaveCount(0)
  await assertStorageIsolation(page)
  wire.assertComplete()
})

test("simulated pagehide and persisted pageshow clear unsubmitted sensitive input", async ({
  page,
}) => {
  await page.goto("/login")
  await fillSignIn(page)
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })),
  )
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  await fillSignIn(page)
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  )
  await expect(page.getByLabel("Email address", { exact: true })).toHaveValue("")
})

test("real full-document departure retires authentication before returning", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const lifecycle: { type: string; persisted: boolean }[] = []
  await page.exposeFunction(
    "reportTestLifecycle",
    (event: { type: string; persisted: boolean }) => {
      lifecycle.push(event)
    },
  )
  await page.addInitScript(() => {
    for (const type of ["pagehide", "pageshow"])
      window.addEventListener(type, (event) => {
        const report = Reflect.get(window, "reportTestLifecycle") as (event: {
          type: string
          persisted: boolean
        }) => Promise<void>
        void report({ type, persisted: (event as PageTransitionEvent).persisted })
      })
  })
  const wire = await mockCognito(context, baseURL!)
  wire.signIn()
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await page.evaluate(() => {
    Reflect.set(window, "__oldLoginDocument", true)
    // Deliberately exercise a full document departure, not Next.js client routing.
    location.assign(new URL("/?departure=1", location.origin).href)
  })
  // The departure commits a new document asynchronously. Querying destination
  // content while the document swap is in flight can transiently resolve nodes
  // from both documents and trip strict mode, so wait for the intended
  // destination URL and its load state before asserting on the new document.
  await page.waitForURL((url) => url.pathname === "/" && url.searchParams.get("departure") === "1")
  await page.waitForLoadState("load")
  await expect(structurePanel(page, "Array").getByTestId("array-canvas")).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  // This is real departure, not a claim of BFCache: Playwright Chromium normally disables it.
  expect((await page.evaluate(() => Reflect.get(window, "__oldLoginDocument"))) === true).toBe(
    false,
  )
  await testInfo.attach("document-lifecycle-evidence", {
    body: JSON.stringify({
      realDeparture: true,
      restoredOldDocument: false,
      persistedPageShowObserved: lifecycle.some(
        (event) => event.type === "pageshow" && event.persisted,
      ),
      events: lifecycle,
    }),
    contentType: "application/json",
  })
  wire.assertComplete()
})

test("mobile 320px layout supports keyboard validation and Enter-key submission", async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const wire = await mockCognito(context, baseURL!)
  wire.signIn()
  await page.goto("/login")
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByLabel("Email address", { exact: true })).toBeFocused()
  await captureStorageBaseline(page)
  await page.keyboard.type(SYNTHETIC_EMAIL)
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused()
  await page.keyboard.type(SYNTHETIC_PASSWORD)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  wire.assertComplete()
})

test("before hydration, native credential submission is impossible", async ({ page, context }) => {
  // Delay application JavaScript, not the document. The server shell contains no form.
  await context.route(/\/_next\/static\/.*\.js(?:\?.*)?$/, (route) =>
    route.abort("blockedbyclient"),
  )
  await page.goto("/login", { waitUntil: "domcontentloaded" })
  await expect(page.getByText("Preparing sign-in…", { exact: true })).toBeVisible()
  await expect(page.locator("form,input,button[type=submit]")).toHaveCount(0)
  await page.keyboard.press("Enter")
  expect(new URL(page.url()).search).toBe("")
})
