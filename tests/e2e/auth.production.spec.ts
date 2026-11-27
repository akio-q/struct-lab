import { test, expect } from "./fixtures"
import {
  assertStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "./auth-support"

test("production login loads the SDK only after explicit sign-in and keeps server HTML/RSC neutral", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  await installStorageAudit(context)
  const wire = await mockCognito(context, baseURL!)
  const tokens = syntheticTokens()
  wire.signIn({ AuthenticationResult: tokens })
  const scripts: string[] = []
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname)
  })
  const response = await page.goto("/login")
  const html = await response!.text()
  expect(html.includes("<form")).toBe(false)
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("login-desktop.png"), fullPage: true })
  const initialScripts = [...scripts]
  expect(wire.operations).toHaveLength(0)
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  const lazyScripts = scripts.filter((script) => !initialScripts.includes(script))
  expect(lazyScripts.length).toBeGreaterThan(0)
  const rsc = await page.evaluate(async () => {
    const response = await fetch("/login?_rsc=synthetic-smoke", { headers: { RSC: "1" } })
    return response.text()
  })
  for (const secret of [
    SYNTHETIC_EMAIL,
    SYNTHETIC_PASSWORD,
    tokens.AccessToken,
    tokens.IdToken,
    tokens.RefreshToken!,
  ]) {
    expect(html.includes(secret)).toBe(false)
    expect(rsc.includes(secret)).toBe(false)
  }
  expect(rsc.includes("teacherHint")).toBe(false)
  await assertStorageIsolation(page)
  await testInfo.attach("production-script-boundary", {
    body: JSON.stringify({ initialScripts, signInLazyScripts: lazyScripts }),
    contentType: "application/json",
  })
  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  wire.assertComplete()
})

test("production mobile login remains usable at 320px with reduced motion", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/login")
  await expect(page.getByRole("button", { name: "Sign In", exact: true })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.screenshot({ path: testInfo.outputPath("login-mobile.png"), fullPage: true })
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByLabel("Email address", { exact: true })).toBeFocused()
})

test.describe("no-env production", () => {
  test.use({ baseURL: "http://localhost:3101" })
  test("renders safe unavailable login while public routes still work", async ({
    page,
    context,
  }) => {
    const external: string[] = []
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== "http://localhost:3101")
        external.push(request.resourceType())
    })
    await page.goto("/login")
    await expect(page.getByRole("heading", { name: "Sign-In Unavailable" })).toBeVisible()
    await expect(page.locator("form,input")).toHaveCount(0)
    await page.getByRole("link", { name: "Back to playground", exact: true }).click()
    await expect(page.getByTestId("array-canvas")).toBeVisible()
    await page.goto("/register")
    await expect(
      page.getByRole("heading", { name: "Registration unavailable", exact: true }),
    ).toBeVisible()
    expect(external).toEqual([])
    expect((await context.cookies()).length).toBe(0)
  })
})
