import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures"

/**
 * P5-08.4b.3: narrow reproduction of the existing development W-01 scenario
 * ("successful registration renders the server receipt and trims input")
 * against the configured `next start` build. The development spec hard-codes
 * `http://localhost:3000`; this copy derives the API mock from the production
 * base URL so the same behavioural assertions run unchanged.
 */
const STUDENT = {
  studentId: "3f1d2c9b-7a44-4e1c-9f2a-0d2c8e5b1a77",
  fullName: "Ada Lovelace",
  group: "CS-101",
  createdAt: "2026-11-11T18:00:00.000Z",
} as const

const registrationErrors = new WeakMap<Page, string[]>()

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  registrationErrors.set(page, errors)
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    // Any hydration error on this route is a W-01 regression and must fail.
    if (
      new URL(page.url()).pathname === "/register" &&
      message.type() === "error" &&
      /hydrat/i.test(message.text())
    ) {
      errors.push(message.text())
    }
  })
})

test.afterEach(async ({ page }) => {
  expect(registrationErrors.get(page), "Registration runtime/hydration errors").toEqual([])
})

test("successful registration renders the server receipt and trims input", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("The registration smoke requires an explicit production baseURL")

  let posts = 0
  let payload: unknown
  let headers: Record<string, string> = {}

  await page.route(`${baseURL}/students`, async (route) => {
    posts += 1
    payload = route.request().postDataJSON()
    headers = route.request().headers()

    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    })
  })

  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/register")
  await expect(page.getByRole("heading", { level: 1, name: "Student registration" })).toBeVisible()
  await expect(page.getByRole("main")).toHaveAttribute("id", "main-content")

  await page.getByLabel("Full name").fill("  Ada Lovelace  ")
  await page.getByLabel("Group").fill("  CS-101  ")
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
  await expect(page.getByText(STUDENT.fullName)).toBeVisible()
  await expect(page.getByText(STUDENT.group)).toBeVisible()
  await expect(page.getByText(STUDENT.studentId)).toBeVisible()
  await expect(page.locator("time")).toHaveAttribute("datetime", STUDENT.createdAt)

  expect(posts).toBe(1)
  expect(payload).toEqual({ fullName: "Ada Lovelace", group: "CS-101" })
  expect(headers["content-type"]).toBe("application/json")
  expect(headers.authorization).toBeUndefined()

  await page.getByRole("button", { name: "Register another student" }).click()

  await expect(page.getByLabel("Full name")).toHaveValue("")
  await expect(page.getByLabel("Group")).toHaveValue("")
  await expect(page.getByLabel("Full name")).toBeFocused()
})
