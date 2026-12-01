import { expect, test } from "./fixtures"
import { openPlayground, structureTab } from "./helpers"

test("homepage loads", async ({ page }) => {
  await page.goto("/")

  await expect(page).toHaveTitle(/StructLab/)
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
})

test("Register opens the student registration page from the Playground", async ({ page }) => {
  await openPlayground(page)

  await page.getByRole("link", { name: "Register", exact: true }).click()

  await expect(page).toHaveURL("/register")
  await expect(page.getByRole("heading", { level: 1, name: "Student registration" })).toBeVisible()
})

test("account links show keyboard focus and Teacher Login opens teacher sign-in", async ({
  page,
}) => {
  await openPlayground(page)

  const account = page.getByRole("navigation", { name: "Account" })
  const register = account.getByRole("link", { name: "Register", exact: true })
  const teacherLogin = account.getByRole("link", { name: "Teacher Login", exact: true })

  await structureTab(page, "Array").focus()
  await page.keyboard.press("Tab")
  await expect(register).toBeFocused()
  await expect(register).not.toHaveCSS("box-shadow", "none")
  await page.keyboard.press("Tab")
  await expect(teacherLogin).toBeFocused()
  await expect(teacherLogin).not.toHaveCSS("box-shadow", "none")
  await page.keyboard.press("Enter")

  await expect(page).toHaveURL("/login")
  await expect(page.getByRole("heading", { level: 1, name: "Teacher Sign-In" })).toBeVisible()
})
