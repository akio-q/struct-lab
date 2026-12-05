import { devices, type Page } from "@playwright/test"
import { expect, test } from "./fixtures"

const API_ORIGIN = "http://localhost:3000"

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
    // The playground has a known reduced-motion warning; any hydration
    // warning on this new route is a regression and must fail the test.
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

async function openRegistration(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/register")
  await expect(page.getByRole("heading", { level: 1, name: "Student registration" })).toBeVisible()
  await expect(page.getByRole("main")).toHaveAttribute("id", "main-content")
}

async function fillForm(page: Page, fullName = "Ada Lovelace", group = "CS-101") {
  await page.getByLabel("Full name").fill(fullName)
  await page.getByLabel("Group").fill(group)
}

async function mockCreateStudent(page: Page, handler: Parameters<Page["route"]>[1]) {
  await page.route(`${API_ORIGIN}/students`, handler)
}

test("registration page exposes the public form and navigation", async ({ page }, testInfo) => {
  await openRegistration(page)

  await expect(page).toHaveTitle(/Student registration/)
  await expect(page.getByLabel("Full name")).toBeVisible()
  await expect(page.getByLabel("Group")).toBeVisible()
  await expect(page.getByRole("link", { name: "Back to playground" })).toHaveAttribute("href", "/")
  await expect(page.getByRole("button", { name: "Check API status" })).toBeVisible()
  // Do not inject caret-color styles into server inputs while React is still hydrating.
  await page.screenshot({
    path: testInfo.outputPath("register-desktop.png"),
    fullPage: true,
    caret: "initial",
  })
})

test("validation blocks submission and focuses the first invalid field", async ({ page }) => {
  let posts = 0

  await mockCreateStudent(page, async (route) => {
    posts += 1
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    })
  })

  await openRegistration(page)
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByText("Enter your full name.")).toBeVisible()
  await expect(page.getByText("Enter your group.")).toBeVisible()
  await expect(page.getByLabel("Full name")).toBeFocused()
  expect(posts).toBe(0)
})

test("Unicode registration validation rejects unsupported and no-visible-content input", async ({
  page,
}) => {
  let posts = 0
  await mockCreateStudent(page, async (route) => {
    if (route.request().method() === "POST") posts += 1
    await route.abort()
  })

  await openRegistration(page)
  await fillForm(page, "\u200B")
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(
    page.getByText("Full name contains characters that are not supported."),
  ).toBeVisible()
  expect(posts).toBe(0)

  await fillForm(page, "Sample Student", "\u200D")
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByText("Enter a group that includes visible characters.")).toBeVisible()
  expect(posts).toBe(0)
})

test("successful registration renders the server receipt and trims input", async ({ page }) => {
  let posts = 0
  let payload: unknown
  let headers: Record<string, string> = {}

  await mockCreateStudent(page, async (route) => {
    posts += 1
    payload = route.request().postDataJSON()
    headers = route.request().headers()

    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    })
  })

  await openRegistration(page)
  await fillForm(page, "  Ada Lovelace  ", "  CS-101  ")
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

test("rapid double submission sends one request", async ({ page }) => {
  let posts = 0

  await mockCreateStudent(page, async (route) => {
    posts += 1
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    })
  })

  await openRegistration(page)
  await fillForm(page)

  await page.locator("form").evaluate((form: HTMLFormElement) => {
    form.requestSubmit()
    form.requestSubmit()
  })

  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
  expect(posts).toBe(1)
})

test("a server error is treated as uncertain until acknowledged", async ({ page }) => {
  let posts = 0

  await mockCreateStudent(page, async (route) => {
    posts += 1
    await route.fulfill({
      status: posts === 1 ? 500 : 201,
      contentType: "application/json",
      body: JSON.stringify(posts === 1 ? { error: "Internal server error" } : STUDENT),
    })
  })

  await openRegistration(page)
  await fillForm(page)
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByText("Registration may have completed")).toBeVisible()
  await expect(page.getByText(/could create a duplicate record/i)).toBeVisible()
  await expect(page.getByLabel("Full name")).toHaveValue("Ada Lovelace")
  await expect(page.getByLabel("Group")).toHaveValue("CS-101")

  const acknowledgement = page.getByRole("checkbox", {
    name: "I understand this student may already be registered.",
  })

  await expect(acknowledgement).not.toBeChecked()
  await expect(page.getByRole("button", { name: "Register student" })).toBeDisabled()
  expect(posts).toBe(1)

  await acknowledgement.check()

  await expect(page.getByRole("button", { name: "Register student" })).toBeEnabled()
  expect(posts).toBe(1)

  await page.getByRole("button", { name: "Register student" }).click()
  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
  expect(posts).toBe(2)
})

for (const status of [400, 413, 415, 429]) {
  test(`HTTP ${status} shows safe feedback without exposing the response`, async ({ page }) => {
    let posts = 0
    await mockCreateStudent(page, async (route) => {
      posts += 1
      await route.fulfill({ status, contentType: "text/html", body: "private-gateway-detail" })
    })
    await openRegistration(page)
    await fillForm(page)
    await page.getByRole("button", { name: "Register student" }).click()

    const title =
      status === 429
        ? "Registration may have completed"
        : status === 400
          ? "Check your details"
          : "Request not accepted"
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await expect(page.getByText("private-gateway-detail")).toHaveCount(0)
    await expect(page.getByLabel("Group")).toHaveValue("CS-101")
    expect(posts).toBe(1)
    if (status === 429) {
      await expect(page.getByRole("button", { name: "Register student" })).toBeDisabled()
    }
  })
}

test("an invalid success response remains ambiguous", async ({ page }) => {
  await mockCreateStudent(page, (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ fullName: "Ada" }),
    }),
  )
  await openRegistration(page)
  await fillForm(page)
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByText("Registration could not be confirmed", { exact: true })).toBeVisible()
  await expect(page.getByText(/could create a duplicate record/)).toBeVisible()
  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Register student" })).toBeDisabled()
})

test("long Unicode receipts stay readable on narrow and desktop layouts", async ({ page }) => {
  const receipt = { ...STUDENT, fullName: "名".repeat(200), group: "組".repeat(50) }
  await mockCreateStudent(page, (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(receipt),
    }),
  )
  await openRegistration(page)
  await fillForm(page)
  await page.getByRole("button", { name: "Register student" }).click()
  await expect(page.getByText(receipt.fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(receipt.group, { exact: true })).toBeVisible()

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const clipped = await page
      .getByRole("button", { name: "Register another student" })
      .evaluate((button) => {
        const panel = button.closest('[role="status"]')!
        return panel.scrollWidth > panel.clientWidth + 1
      })
    expect(clipped, `Receipt overflow at ${width}px`).toBe(false)
  }
})

test("a network failure is ambiguous and retains the form values", async ({ page }) => {
  await mockCreateStudent(page, (route) => route.abort("failed"))

  await openRegistration(page)
  await fillForm(page)
  await page.getByRole("button", { name: "Register student" }).click()

  await expect(page.getByText("Registration may have completed")).toBeVisible()
  await expect(page.getByText(/may have reached the service/i)).toBeVisible()
  await expect(page.getByLabel("Full name")).toHaveValue("Ada Lovelace")
  await expect(page.getByLabel("Group")).toHaveValue("CS-101")
  await expect(
    page.getByRole("checkbox", {
      name: "I understand this student may already be registered.",
    }),
  ).toBeVisible()
})

test("health check is user-triggered and never called on mount", async ({ page }) => {
  let healthRequests = 0

  await page.route(`${API_ORIGIN}/health`, async (route) => {
    healthRequests += 1
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", service: "struct-lab-backend" }),
    })
  })

  await openRegistration(page)

  await expect(
    page.getByText("Not checked. Registration does not require a health check."),
  ).toBeVisible()
  expect(healthRequests).toBe(0)

  await page.getByRole("button", { name: "Check API status" }).click()

  await expect(page.getByText("The API is reachable.")).toBeVisible()
  expect(healthRequests).toBe(1)
})

test("a failed health check does not block registration", async ({ page }) => {
  await page.route(`${API_ORIGIN}/health`, (route) => route.abort("failed"))
  await mockCreateStudent(page, (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    }),
  )
  await openRegistration(page)
  await page.getByRole("button", { name: "Check API status" }).click()
  await expect(
    page.getByText("The health check failed. Registration may still work."),
  ).toBeVisible()
  await fillForm(page)
  await page.getByRole("button", { name: "Register student" }).click()
  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
})

test("registration works with the keyboard", async ({ page }) => {
  await mockCreateStudent(page, async (route) => {
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(STUDENT),
    })
  })

  await openRegistration(page)

  await page.keyboard.press("Tab")
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("main")).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Full name")).toBeFocused()
  await page.keyboard.type("Ada Lovelace")
  await page.keyboard.press("Tab")

  await expect(page.getByLabel("Group")).toBeFocused()

  await page.keyboard.type("CS-101")
  await page.keyboard.press("Tab")

  await expect(page.getByRole("button", { name: "Register student" })).toBeFocused()

  await page.keyboard.press("Enter")

  await expect(page.getByRole("heading", { name: "Registration confirmed" })).toBeVisible()
})

test("back-to-playground link returns to the playground", async ({ page }) => {
  await openRegistration(page)

  await page.getByRole("link", { name: "Back to playground" }).click()

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()
})

test("leaving an edited form requires confirmation", async ({ page }) => {
  await openRegistration(page)
  await fillForm(page)
  page.once("dialog", (dialog) => dialog.dismiss())
  await page.getByRole("link", { name: "Back to playground" }).click()
  await expect(page).toHaveURL(/\/register$/)
  await expect(page.getByLabel("Full name")).toHaveValue("Ada Lovelace")
})

// Missing API configuration is covered by unit tests. This suite runs one dev
// server with NEXT_PUBLIC_API_BASE_URL inlined so same-origin page.route()
// mocking stays deterministic; a second missing-config build is not practical.
test.describe("mobile registration", () => {
  const pixel = devices["Pixel 5"]
  // Only context options belong in a describe group; defaultBrowserType is a
  // worker option and cannot be overridden here.
  test.use({
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: pixel.deviceScaleFactor,
    userAgent: pixel.userAgent,
    isMobile: pixel.isMobile,
    hasTouch: pixel.hasTouch,
  })

  test("mobile layout has no horizontal overflow and keeps touch targets", async ({
    page,
  }, testInfo) => {
    await openRegistration(page)

    await expect(page.getByLabel("Full name")).toBeVisible()

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    )

    expect(hasHorizontalOverflow).toBe(false)

    const nameBox = await page.getByLabel("Full name").boundingBox()
    const submitBox = await page.getByRole("button", { name: "Register student" }).boundingBox()

    expect(nameBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.screenshot({
      path: testInfo.outputPath("register-mobile.png"),
      fullPage: true,
      caret: "initial",
    })
  })
})
