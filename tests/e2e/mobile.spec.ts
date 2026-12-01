import { devices } from "@playwright/test"
import { expect, test } from "./fixtures"
import { openPlayground, structurePanel } from "./helpers"

test.use({ ...devices["Pixel 5"] })

test("mobile layout runs an operation with a fixed playback dock", async ({ page }) => {
  await openPlayground(page)

  await expect(page.getByRole("tablist", { name: "Structures" })).toBeVisible()

  const panel = structurePanel(page, "Array")
  const dock = page.getByRole("region", { name: "Playback" })

  await expect(panel.getByTestId("array-capacity")).toHaveText("4")
  await expect(panel.getByTestId("array-canvas")).toBeVisible()
  await expect(dock).toBeVisible()
  await expect(dock).toHaveCSS("position", "fixed")

  await panel.getByRole("spinbutton", { name: "Value", exact: true }).fill("42")
  await panel.getByRole("button", { name: "Append", exact: true }).click()

  await expect(panel.getByTestId("array-length")).toHaveText("length 4 / 4")
  await expect(dock.getByText("Step 2 of 2", { exact: true })).toBeVisible()
  await expect(dock.getByRole("button", { name: "Play" })).toBeEnabled()

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  )

  expect(hasHorizontalOverflow).toBe(false)

  const appendBox = await panel.getByRole("button", { name: "Append", exact: true }).boundingBox()
  const playBox = await dock.getByRole("button", { name: "Play" }).boundingBox()

  expect(appendBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(playBox?.width ?? 0).toBeGreaterThanOrEqual(44)
  expect(playBox?.height ?? 0).toBeGreaterThanOrEqual(44)
})

test("account links fit a narrow touch viewport and open both existing pages", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openPlayground(page)

  const account = page.getByRole("navigation", { name: "Account" })
  const register = account.getByRole("link", { name: "Register", exact: true })
  const teacherLogin = account.getByRole("link", { name: "Teacher Login", exact: true })

  for (const link of [register, teacherLogin]) {
    await expect(link).toBeVisible()
    await expect(link).toBeInViewport({ ratio: 1 })
    const box = await link.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  await register.tap()
  await expect(page).toHaveURL("/register")
  await page.goBack()
  await teacherLogin.tap()
  await expect(page).toHaveURL("/login")
})
