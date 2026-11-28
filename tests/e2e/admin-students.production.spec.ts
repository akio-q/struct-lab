import type { BrowserContext, Page } from "@playwright/test"
import { test, expect } from "./fixtures"
import {
  assertContextStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
} from "./auth-support"
import { mockAdminStudents, PROTECTED_ADMIN_PATHNAME, student, studentsPage } from "./admin-support"

type Wire = Awaited<ReturnType<typeof mockCognito>>

async function signIn(page: Page, context: BrowserContext, baseURL: string): Promise<Wire> {
  const wire = await mockCognito(context, baseURL)
  wire.signIn()
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  return wire
}

test.beforeEach(async ({ context }) => {
  await installStorageAudit(context)
})

test.afterEach(async ({ context }) => {
  await assertContextStorageIsolation(context)
})

test("production admin document is neutral and real prefetch/RSC traffic stays application", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const documentResponse = await page.goto(PROTECTED_ADMIN_PATHNAME)
  const html = await documentResponse!.text()
  expect(html.includes("<table")).toBe(false)
  expect(html.includes("records loaded")).toBe(false)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)

  const prefetches: { url: string; prefetch: string }[] = []
  const rscBodies: Promise<string>[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== baseURL || url.pathname !== PROTECTED_ADMIN_PATHNAME) return
    const prefetch = request.headers()["next-router-prefetch"]
    if (prefetch !== undefined) prefetches.push({ url: url.pathname, prefetch })
  })
  page.on("response", (response) => {
    const request = response.request()
    const url = new URL(request.url())
    if (url.origin !== baseURL || url.pathname !== PROTECTED_ADMIN_PATHNAME) return
    const headers = request.headers()
    if (headers.rsc !== "1" && headers["next-router-prefetch"] === undefined) return
    rscBodies.push(response.text().catch(() => ""))
  })

  const api = await mockAdminStudents(page, baseURL!)
  const rows = [student(201, { fullName: "Production Synthetic Student" })]
  api.expect({ cursor: null, body: studentsPage(rows, null) })
  const wire = await signIn(page, context, baseURL!)

  // The installed production runtime may prefetch the authenticated link on
  // its own; otherwise repeat a real router prefetch until it is observed.
  await expect
    .poll(
      async () => {
        if (prefetches.length === 0)
          await page.evaluate((href) => {
            const next = Reflect.get(window, "next") as
              { router?: { prefetch(href: string): void } } | undefined
            next?.router?.prefetch(href)
          }, PROTECTED_ADMIN_PATHNAME)
        return prefetches.length
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0)
  expect(["0", "1", "2", "3"]).toContain(prefetches[0].prefetch)
  expect(prefetches[0].url).toBe(PROTECTED_ADMIN_PATHNAME)
  expect(api.requests).toEqual([])

  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByText(rows[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()

  await expect.poll(() => rscBodies.length, { timeout: 10_000 }).toBeGreaterThan(0)
  const rsc = (await Promise.all(rscBodies)).join("\n")
  for (const secret of ["Production Synthetic Student", "records loaded", "teacherHint"]) {
    expect(rsc.includes(secret)).toBe(false)
    expect(html.includes(secret)).toBe(false)
  }

  await testInfo.attach("production-admin-prefetch", {
    body: JSON.stringify({ prefetches, apiRequests: api.requests, documentBytes: html.length }),
    contentType: "application/json",
  })
  wire.assertComplete()
  api.assertComplete()
})

test.describe("no-env production", () => {
  test.use({ baseURL: "http://localhost:3101" })

  test("admin listing is unavailable without protected requests or persistence", async ({
    page,
    context,
  }) => {
    const external: string[] = []
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== "http://localhost:3101")
        external.push(request.resourceType())
    })
    await page.goto(PROTECTED_ADMIN_PATHNAME)
    await expect(page.getByRole("heading", { name: "Listing Unavailable" })).toBeVisible()
    await expect(page.getByRole("table")).toHaveCount(0)
    await expect(page.getByText(/records loaded/)).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toHaveCount(0)
    expect(external).toEqual([])
    expect((await context.cookies()).length).toBe(0)
  })
})
