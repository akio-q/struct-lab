import type { BrowserContext, Page } from "@playwright/test"
import { test, expect } from "./fixtures"
import {
  assertContextStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  syntheticTokens,
} from "./auth-support"
import {
  mockAdminStudents,
  observeAdminTraffic,
  PROTECTED_ADMIN_PATHNAME,
  shortLivedSyntheticTokens,
  student,
  studentsPage,
  type AdminRow,
} from "./admin-support"

type Wire = Awaited<ReturnType<typeof mockCognito>>

const CURSOR_TWO = "opaque +/= &cursor"
const PAGE_ONE = Array.from({ length: 20 }, (_, index) => student(index + 1))

test.beforeEach(async ({ context }) => {
  await installStorageAudit(context)
})

test.afterEach(async ({ context }) => {
  await assertContextStorageIsolation(context)
})

async function signIn(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  tokens = syntheticTokens(),
): Promise<Wire> {
  const wire = await mockCognito(context, baseURL)
  wire.signIn({ AuthenticationResult: tokens })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  return wire
}

async function viewStudents(page: Page) {
  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
}

async function readyListing(page: Page, baseURL: string, rows: readonly AdminRow[] = PAGE_ONE) {
  const api = await mockAdminStudents(page, baseURL)
  api.expect({ cursor: null, body: studentsPage(rows, CURSOR_TWO) })
  return api
}

test("anonymous document navigation renders a neutral shell without a protected request", async ({
  page,
  baseURL,
}) => {
  const api = await mockAdminStudents(page, baseURL!)
  const observed = observeAdminTraffic(page, baseURL!)

  const response = await page.goto(PROTECTED_ADMIN_PATHNAME)

  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle("Students · StructLab")
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Sign Out", exact: true })).toHaveCount(0)
  expect(observed.filter((entry) => entry.includes(":api:"))).toEqual([])
  expect(api.requests).toEqual([])
  api.assertComplete()
})

test("authenticated View Students loads exactly one first page with a synthetic bearer and limit 20", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  const observed = observeAdminTraffic(page, baseURL!)
  const wire = await signIn(page, context, baseURL!)

  await expect(page.getByRole("link", { name: "View Students", exact: true })).toHaveAttribute(
    "href",
    PROTECTED_ADMIN_PATHNAME,
  )
  await viewStudents(page)
  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()
  await expect(page.getByText(/Not a total student count/)).toBeVisible()

  await expect(page.getByRole("columnheader", { name: "Full name" })).toBeVisible()
  await expect(page.getByRole("columnheader", { name: "Group" })).toBeVisible()
  await expect(page.getByRole("columnheader", { name: "Registered" })).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(PAGE_ONE[19].fullName, { exact: true })).toBeVisible()

  expect(api.requests).toEqual([{ method: "GET", cursor: null, limit: "20" }])
  expect(
    observed.some((entry) => entry === "fetch:application:rsc"),
    observed.join(", "),
  ).toBe(true)
  expect(
    observed.some((entry) => entry === "fetch:api:protected"),
    observed.join(", "),
  ).toBe(true)
  wire.assertComplete()
  api.assertComplete()
})

test("teacherHint=false still exposes the fixed View Students link and leaves access to the service", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  const wire = await signIn(page, context, baseURL!, syntheticTokens({ groups: [] }))

  await expect(page.getByRole("link", { name: "View Students", exact: true })).toHaveAttribute(
    "href",
    PROTECTED_ADMIN_PATHNAME,
  )
  await viewStudents(page)
  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  expect(api.requests).toHaveLength(1)
  wire.assertComplete()
  api.assertComplete()
})

test("Load More forwards the exact opaque cursor, appends rows and stops at the terminal page", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  const next = [student(21), student(22)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()

  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText("22 records loaded · Not a total student count")).toBeVisible()
  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(next[1].fullName, { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toHaveCount(0)
  expect(api.requests).toEqual([
    { method: "GET", cursor: null, limit: "20" },
    { method: "GET", cursor: CURSOR_TWO, limit: "20" },
  ])
  wire.assertComplete()
  api.assertComplete()
})

test("Refresh restarts page one and replaces accepted rows without reusing the old cursor", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  const replacement = [student(90, { fullName: "Replacement Student" })]
  api.expect({ cursor: null, body: studentsPage(replacement, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Refresh", exact: true }).click()

  await expect(page.getByText("Replacement Student", { exact: true })).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, null])
  wire.assertComplete()
  api.assertComplete()
})

test("cancelling an incremental request preserves accepted rows and shows no transport error", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({ cursor: CURSOR_TWO, hold, body: studentsPage([student(21)], null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()

  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Cancel Loading", exact: true }).click()
  release()

  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(/Could not reach|timed out|temporarily unavailable/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toBeVisible()
  expect(api.requests).toHaveLength(2)
  wire.assertComplete()
  api.assertComplete()
})

test("an empty terminal page shows the final empty state without a table or Load More", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({ cursor: null, body: studentsPage([], null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)

  await expect(
    page.getByText("No registered students were found. You’ve reached the end of the listing."),
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText("0 records loaded · Not a total student count")).toBeVisible()
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("an empty intermediate page exposes Load More and then renders the next page", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({ cursor: null, body: studentsPage([], CURSOR_TWO) })
  const next = [student(31)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)

  await expect(page.getByText(/No records on this page/)).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO])
  wire.assertComplete()
  api.assertComplete()
})

test("an initial network failure offers an explicit retry that reuses page-one parameters", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({ cursor: null, abort: true })
  api.expect({ cursor: null, body: studentsPage(PAGE_ONE, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)

  await expect(page.getByText(/Could not reach the service/)).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, null])
  wire.assertComplete()
  api.assertComplete()
})

test("an incremental server failure preserves accepted rows and retries the exact cursor", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({ cursor: CURSOR_TWO, status: 500, body: { error: "synthetic" } })
  const next = [student(41)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText(/temporarily unavailable/)).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("21 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO, CURSOR_TWO])
  wire.assertComplete()
  api.assertComplete()
})

test("a malformed success is non-retryable and keeps protected content suppressed", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({
    cursor: CURSOR_TWO,
    body: { items: [{ ...student(51), createdAt: 42 }], nextCursor: null },
  })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText(/response could not be read safely/)).toBeVisible()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("429 exposes a retryable busy message and a later retry succeeds", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({ cursor: CURSOR_TWO, status: 429, body: { error: "busy" } })
  const next = [student(61)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText(/The service is busy/)).toBeVisible()
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("21 records loaded · Not a total student count")).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("403 suppresses records, count and pagination, never refreshes, and signs out to a fresh login", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({ cursor: CURSOR_TWO, status: 403, body: { error: "forbidden" } })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  const denied = page.getByRole("heading", { name: "Access Denied" })
  await expect(denied).toBeVisible()
  await expect(denied).toBeFocused()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toHaveCount(0)
  expect(wire.operations).toHaveLength(2)

  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toHaveAttribute(
    "href",
    "/login",
  )

  wire.signIn()
  await page.getByRole("link", { name: "Teacher Sign-In", exact: true }).click()
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()

  api.expect({ cursor: null, body: studentsPage([student(70)], null) })
  await viewStudents(page)
  await expect(page.getByText("Synthetic Student 70", { exact: true })).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("401 renewal hides records during refresh and resumes the replayed page", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({ cursor: CURSOR_TWO, status: 401, body: { error: "expired" } })
  const next = [student(81)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", async () => {
    await gate
    return { body: { AuthenticationResult: syntheticTokens({ drift: 15, omitRefresh: true }) } }
  })

  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByText(/Renewing your session/)).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  release()

  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("21 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO, CURSOR_TWO])
  expect(wire.operations).toContain("InitiateAuth:REFRESH_TOKEN_AUTH")
  wire.assertComplete()
  api.assertComplete()
})

test("expired local session requires explicit Retry Renewal and then loads page one", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await mockAdminStudents(page, baseURL!)
  const wire = await signIn(page, context, baseURL!, shortLivedSyntheticTokens(8))

  await expect(page.getByRole("heading", { name: "Session Needs Renewal" })).toBeVisible({
    timeout: 15_000,
  })

  await page.evaluate((href) => {
    const next = Reflect.get(window, "next") as
      { router?: { push(href: string): void } } | undefined
    next?.router?.push(href)
  }, PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()

  await expect(
    page.getByText(
      "Your session needs renewal. Retry renewal to load the listing from the first page.",
    ),
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  expect(api.requests).toEqual([])

  const restarted = [student(91)]
  api.expect({ cursor: null, body: studentsPage(restarted, null) })
  wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", {
    AuthenticationResult: syntheticTokens({ drift: 15, omitRefresh: true }),
  })
  await page.getByRole("button", { name: "Retry Renewal", exact: true }).click()

  await expect(page.getByText(restarted[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null])
  expect(
    wire.operations.filter((operation) => operation === "InitiateAuth:REFRESH_TOKEN_AUTH"),
  ).toHaveLength(1)
  wire.assertComplete()
  api.assertComplete()
})

test("local sign-out suppresses records immediately and a late incremental response cannot restore them", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({ cursor: CURSOR_TWO, hold, body: studentsPage([student(101)], null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  release()
  await page.waitForTimeout(250)

  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText("Synthetic Student 101", { exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  expect(api.requests).toHaveLength(2)
  wire.assertComplete()
  api.assertComplete()
})

test("long Unicode names and malformed dates render safely at 320px without page overflow", async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  const longName = `Олена <img src=x onerror="window.__pwned=true"> ${"Довге-ім’я-".repeat(6)} 😀`
  const longGroup = `ІП-21-${"дуже-довга-група-".repeat(4)}`
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    body: studentsPage(
      [
        student(111, {
          fullName: longName,
          group: longGroup,
          createdAt: "not-a-real-date",
        }),
      ],
      null,
    ),
  })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)

  await expect(page.getByText("Date unavailable")).toBeVisible()
  await expect(page.getByText(longName, { exact: true })).toBeVisible()
  await expect(page.getByText(longGroup, { exact: true })).toBeVisible()
  await expect(page.locator("img")).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, "__pwned"))).toBeUndefined()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  const scroll = await page
    .getByRole("region", { name: "Student records" })
    .evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }))
  expect(scroll.scroll).toBeGreaterThan(scroll.client)
  wire.assertComplete()
  api.assertComplete()
})

test("table and controls support keyboard focus, a labelled scroll region and reduced motion", async ({
  page,
  context,
  baseURL,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const api = await readyListing(page, baseURL!)
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByRole("table")).toBeVisible()

  const region = page.getByRole("region", { name: "Student records" })
  await expect(region).toHaveAttribute("tabindex", "0")
  await expect(region).toHaveAttribute("aria-describedby", "students-scroll-help")
  await region.focus()
  await expect(region).toBeFocused()
  await expect(page.getByRole("status")).toHaveAttribute("aria-live", "polite")
  await expect(region).toHaveAttribute("aria-busy", "false")

  await page.getByRole("button", { name: "Load More", exact: true }).focus()
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toBeFocused()
  wire.assertComplete()
  api.assertComplete()
})

test("student text stays out of storage, URL, title, console and other documents", async ({
  page,
  context,
  baseURL,
}) => {
  const sentinel = "Unique-Sentinel-7f3a"
  const messages: string[] = []
  page.on("console", (message) => messages.push(message.text()))
  page.on("pageerror", (error) => messages.push(error.message))
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    body: studentsPage([student(121, { fullName: `Synthetic ${sentinel}` })], null),
  })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText(`Synthetic ${sentinel}`, { exact: true })).toBeVisible()

  const state = await page.evaluate((value) => {
    const dump = (storage: Storage) =>
      Object.keys(storage)
        .map((key) => `${key}=${storage.getItem(key) ?? ""}`)
        .join("\n")
    return {
      url: location.href,
      title: document.title,
      local: dump(localStorage),
      session: dump(sessionStorage),
      html: document.documentElement.innerHTML.includes(value),
    }
  }, sentinel)
  expect(state.url).not.toContain(sentinel)
  expect(state.title).not.toContain(sentinel)
  expect(state.local).not.toContain(sentinel)
  expect(state.session).not.toContain(sentinel)
  expect(state.html).toBe(true) // Rendered text only, never markup or storage.
  expect(messages.join("\n")).not.toContain(sentinel)
  expect((await context.cookies()).length).toBe(0)
  wire.assertComplete()
  api.assertComplete()
})

test("a hard reload on the protected route starts anonymous and sends no protected request", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()

  await page.reload()

  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  expect(api.requests).toHaveLength(1)
  wire.assertComplete()
  api.assertComplete()
})

test("real client RSC navigation to the protected route is application traffic, not an API call", async ({
  page,
  baseURL,
}) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()
  const observed = observeAdminTraffic(page, baseURL!)

  await expect
    .poll(
      async () => {
        await page.evaluate((href) => {
          const next = Reflect.get(window, "next") as
            { router?: { push(href: string): void } } | undefined
          next?.router?.push(href)
        }, PROTECTED_ADMIN_PATHNAME)
        return new URL(page.url()).pathname
      },
      { timeout: 10_000 },
    )
    .toBe(PROTECTED_ADMIN_PATHNAME)

  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  expect(observed).toContain("fetch:application:rsc")
  expect(observed.filter((entry) => entry.includes(":api:"))).toEqual([])
})
