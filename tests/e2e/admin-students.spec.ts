import type { BrowserContext, Page } from "@playwright/test"
import { test, expect } from "./fixtures"
import {
  assertContextStorageIsolation,
  assertStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  syntheticTokens,
} from "./auth-support"
import { installNetworkGuard } from "./network-guard"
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

test("Retry-After holds Retry until the controller's wait elapses, then the retry succeeds", async ({
  page,
  context,
  baseURL,
}) => {
  await page.clock.install()
  const api = await readyListing(page, baseURL!)
  api.expect({ cursor: CURSOR_TWO, status: 429, retryAfter: "4", body: { error: "busy" } })
  const next = [student(201)]
  api.expect({ cursor: CURSOR_TWO, body: studentsPage(next, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  // Server floor (4 s) dominates the local jitter: the phase is still `waiting`.
  await expect(
    page.getByText(/The service is busy\. Retry will become available after the required wait\./),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()

  const visible = (await page.locator("body").textContent()) ?? ""
  expect(visible).not.toMatch(/Retry-After|retryAfterMs|beyond-range/)

  await page.clock.fastForward(4_100)
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeEnabled()
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  await expect(page.getByText(next[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("21 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO, CURSOR_TWO])
  wire.assertComplete()
  api.assertComplete()
})

test("an out-of-range Retry-After yields a fixed extended wait with no listing action", async ({
  page,
  context,
  baseURL,
}) => {
  const api = await readyListing(page, baseURL!)
  api.expect({
    cursor: CURSOR_TWO,
    status: 503,
    retryAfter: "999999999999999999999",
    body: { error: "synthetic" },
  })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(
    page.getByText(/The service is temporarily unavailable\. The service requires a longer wait/),
  ).toBeVisible()
  await expect(page.getByText(/Contact the site administrator/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled()
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("20 records loaded · Not a total student count")).toBeVisible()

  const visible = (await page.locator("body").textContent()) ?? ""
  expect(visible).not.toMatch(/Retry-After|retryAfterMs|beyond-range|999999999999/)

  await page.waitForTimeout(250)
  expect(api.requests).toHaveLength(2)
  wire.assertComplete()
  api.assertComplete()
})

test("exhausted retries wait out the final floor, then Refresh restarts page one", async ({
  page,
  context,
  baseURL,
}) => {
  await page.clock.install()
  const api = await mockAdminStudents(page, baseURL!)
  for (let attempt = 0; attempt < 4; attempt += 1)
    api.expect({ cursor: null, status: 503, body: { error: "synthetic" } })
  const restarted = [student(211, { fullName: "Restarted Student" })]
  api.expect({ cursor: null, body: studentsPage(restarted, null) })
  const wire = await signIn(page, context, baseURL!)
  await viewStudents(page)

  // Failure 1: local floor 1000-1250 ms.
  await expect(
    page.getByText(/Retry will become available after the required wait\./),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  await page.clock.fastForward(1_300)
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  // Failure 2: local floor 2000-2500 ms.
  await expect(
    page.getByText(/Retry will become available after the required wait\./),
  ).toBeVisible()
  await page.clock.fastForward(2_600)
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  // Failure 3: local floor 4000-5000 ms.
  await expect(
    page.getByText(/Retry will become available after the required wait\./),
  ).toBeVisible()
  await page.clock.fastForward(5_100)
  await page.getByRole("button", { name: "Retry", exact: true }).click()

  // Failure 4 is non-retryable: one final fixed wait before Refresh unlocks.
  await expect(
    page.getByText(
      /Retry attempts are exhausted\. Refresh will become available after a final wait/,
    ),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
  const refresh = page.getByRole("button", { name: "Refresh", exact: true })
  await expect(refresh).toBeDisabled()

  await page.clock.fastForward(8_100)
  await expect(
    page.getByText(/Retry attempts are exhausted\. Refresh to start again from the first page/),
  ).toBeVisible()
  await expect(refresh).toBeEnabled()
  await refresh.click()

  await expect(page.getByText(restarted[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, null, null, null, null])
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
  await page.clock.install()
  const wire = await signIn(page, context, baseURL!, shortLivedSyntheticTokens(90))
  await page.clock.fastForward(90_000)

  await expect(page.getByRole("heading", { name: "Session Needs Renewal" })).toBeVisible()
  await expect(page.getByRole("status")).toContainText(
    "Your session has expired. Try renewing it to continue.",
  )
  expect(wire.operations).not.toContain("InitiateAuth:REFRESH_TOKEN_AUTH")

  await page.evaluate((href) => {
    const next = Reflect.get(window, "next") as
      { router?: { push(href: string): void } } | undefined
    next?.router?.push(href)
  }, PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()

  await expect(page.getByRole("status")).toContainText(
    "Your session has expired. Try renewing it to continue.",
  )
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  const retryRenewal = page.getByRole("button", { name: "Retry Renewal", exact: true })
  await page.getByRole("button", { name: "Sign Out", exact: true }).press("Tab")
  await expect(retryRenewal).toBeFocused()
  expect(api.requests).toEqual([])
  expect(wire.operations).not.toContain("InitiateAuth:REFRESH_TOKEN_AUTH")

  const restarted = [student(91)]
  api.expect({ cursor: null, body: studentsPage(restarted, null) })
  wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", {
    AuthenticationResult: syntheticTokens({ drift: 15, omitRefresh: true }),
  })
  await page.keyboard.press("Enter")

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

  // A-04: wait for the real router, register the RSC observation, then issue
  // exactly one navigation. The previous expect.poll re-invoked router.push on
  // every sample, which could overlap navigations and make traffic ambiguous.
  await page.waitForFunction(() => {
    const next = Reflect.get(window, "next") as { router?: { push?: unknown } } | undefined
    return typeof next?.router?.push === "function"
  })
  const rsc = page.waitForResponse(
    (response) => {
      const url = new URL(response.url())
      return (
        url.origin === baseURL &&
        url.pathname === PROTECTED_ADMIN_PATHNAME &&
        response.request().headers()["rsc"] === "1"
      )
    },
    { timeout: 10_000 },
  )
  await page.evaluate((href) => {
    const next = Reflect.get(window, "next") as
      { router?: { push(href: string): void } } | undefined
    next?.router?.push(href)
  }, PROTECTED_ADMIN_PATHNAME)
  await page.waitForURL(new RegExp(`${PROTECTED_ADMIN_PATHNAME}$`))
  const response = await rsc
  expect(response.status()).toBe(200)
  expect(response.request().headers()["rsc"]).toBe("1")

  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  expect(observed).toContain("fetch:application:rsc")
  expect(observed.filter((entry) => entry.includes(":api:"))).toEqual([])
})

test("a second 401 after one renewal retires the session and requires fresh sign-in", async ({
  page,
  context,
  baseURL,
}) => {
  const original = syntheticTokens()
  const replacement = syntheticTokens({ drift: 15, omitRefresh: true })
  expect(original.AccessToken === replacement.AccessToken).toBe(false)
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: original.AccessToken,
    body: studentsPage(PAGE_ONE, CURSOR_TWO),
  })
  api.expect({
    cursor: CURSOR_TWO,
    status: 401,
    accessToken: original.AccessToken,
    body: { error: "expired" },
  })
  api.expect({
    cursor: CURSOR_TWO,
    status: 401,
    accessToken: replacement.AccessToken,
    body: { error: "expired-again" },
  })
  const wire = await signIn(page, context, baseURL!, original)
  wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", { AuthenticationResult: replacement })
  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(
    page.getByText("Your local session has ended. Sign in again to request the listing."),
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Load More", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Retry Renewal", exact: true })).toHaveCount(0)

  await page.waitForTimeout(250)
  expect(api.requests).toEqual([
    { method: "GET", cursor: null, limit: "20" },
    { method: "GET", cursor: CURSOR_TWO, limit: "20" },
    { method: "GET", cursor: CURSOR_TWO, limit: "20" },
  ])
  expect(api.tokenMatches).toEqual([true, true, true])
  expect(
    wire.operations.filter((operation) => operation === "InitiateAuth:REFRESH_TOKEN_AUTH"),
  ).toHaveLength(1)

  wire.signIn()
  await page.getByRole("link", { name: "Teacher Sign-In", exact: true }).click()
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("a recoverable renewal failure suppresses records until explicit Retry Renewal restarts page one", async ({
  page,
  context,
  baseURL,
}) => {
  const original = syntheticTokens()
  const replacement = syntheticTokens({ drift: 15, omitRefresh: true })
  expect(original.AccessToken === replacement.AccessToken).toBe(false)
  await page.clock.install()
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: original.AccessToken,
    body: studentsPage(PAGE_ONE, CURSOR_TWO),
  })
  api.expect({
    cursor: CURSOR_TWO,
    status: 401,
    accessToken: original.AccessToken,
    body: { error: "expired" },
  })
  const wire = await signIn(page, context, baseURL!, original)
  // The installed SDK retries every transport/service error up to its audited
  // bound of six total attempts; all six belong to one logical renewal.
  for (let attempt = 0; attempt < 6; attempt += 1)
    wire.enqueue(
      "InitiateAuth:REFRESH_TOKEN_AUTH",
      { __type: "InternalErrorException", message: "synthetic retryable failure" },
      500,
    )
  await viewStudents(page)
  await expect(page.getByText(PAGE_ONE[0].fullName, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Load More", exact: true }).click()

  await expect(page.getByRole("status")).toContainText(
    "The session could not be renewed. Try again.",
    {
      timeout: 20_000,
    },
  )
  await expect(page.getByRole("status")).not.toContainText("Your session has expired")
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  const retryRenewal = page.getByRole("button", { name: "Retry Renewal", exact: true })
  await expect(retryRenewal).toBeEnabled()
  await page.getByRole("button", { name: "Sign Out", exact: true }).press("Tab")
  await expect(retryRenewal).toBeFocused()

  await page.clock.fastForward(250)
  expect(api.requests).toEqual([
    { method: "GET", cursor: null, limit: "20" },
    { method: "GET", cursor: CURSOR_TWO, limit: "20" },
  ])
  expect(
    wire.operations.filter((operation) => operation === "InitiateAuth:REFRESH_TOKEN_AUTH"),
  ).toHaveLength(6)

  const restarted = [student(131)]
  api.expect({
    cursor: null,
    accessToken: replacement.AccessToken,
    body: studentsPage(restarted, null),
  })
  wire.enqueue("InitiateAuth:REFRESH_TOKEN_AUTH", { AuthenticationResult: replacement })
  await page.keyboard.press("Enter")

  await expect(page.getByText(restarted[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO, null])
  expect(api.tokenMatches).toEqual([true, true, true])
  expect(
    wire.operations.filter((operation) => operation === "InitiateAuth:REFRESH_TOKEN_AUTH"),
  ).toHaveLength(7)
  wire.assertComplete()
  api.assertComplete()
})

test("a second tab stays anonymous, loads independent records and survives the first tab's sign-out", async ({
  page,
  context,
  baseURL,
}) => {
  const tokensA = syntheticTokens({ groups: ["teachers"] })
  const tokensB = syntheticTokens({ drift: 5, groups: ["teachers"] })
  expect(tokensA.AccessToken === tokensB.AccessToken).toBe(false)
  const rowsA = [student(301, { fullName: "Tab A Student" })]
  const rowsB = [student(401, { fullName: "Tab B Student" })]
  const wire = await mockCognito(context, baseURL!)
  wire.signIn({ AuthenticationResult: tokensA })
  const apiA = await mockAdminStudents(page, baseURL!)
  apiA.expect({
    cursor: null,
    accessToken: tokensA.AccessToken,
    body: studentsPage(rowsA, null),
  })
  await page.goto("/login")
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await viewStudents(page)
  await expect(page.getByText(rowsA[0].fullName, { exact: true })).toBeVisible()

  const other = await context.newPage()
  const apiB = await mockAdminStudents(other, baseURL!)
  const observedB = observeAdminTraffic(other, baseURL!)
  await other.goto(PROTECTED_ADMIN_PATHNAME)
  await expect(other.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(other.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(other.getByRole("table")).toHaveCount(0)
  await expect(other.getByText(rowsA[0].fullName, { exact: true })).toHaveCount(0)
  await expect(other.getByText(/records loaded/)).toHaveCount(0)
  expect(apiB.requests).toEqual([])
  expect(observedB.filter((entry) => entry.includes(":api:"))).toEqual([])

  // Tab A remains independently authenticated while Tab B is anonymous.
  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.getByText(rowsA[0].fullName, { exact: true })).toBeVisible()

  wire.signIn({ AuthenticationResult: tokensB })
  await other.getByRole("link", { name: "Teacher Sign-In", exact: true }).click()
  await fillSignIn(other)
  await other.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(other.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  apiB.expect({
    cursor: null,
    accessToken: tokensB.AccessToken,
    body: studentsPage(rowsB, null),
  })
  await viewStudents(other)
  await expect(other.getByText(rowsB[0].fullName, { exact: true })).toBeVisible()
  await expect(other.getByText(rowsA[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(rowsB[0].fullName, { exact: true })).toHaveCount(0)

  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(other.getByRole("table")).toBeVisible()
  await expect(other.getByText(rowsB[0].fullName, { exact: true })).toBeVisible()

  for (const target of [page, other]) {
    const stored = await target.evaluate(() => {
      const dump = (storage: Storage) =>
        Object.keys(storage)
          .map((key) => `${key}=${storage.getItem(key) ?? ""}`)
          .join("\n")
      return `${dump(localStorage)}\n${dump(sessionStorage)}`
    })
    expect(stored).not.toContain(rowsA[0].fullName)
    expect(stored).not.toContain(rowsB[0].fullName)
  }

  wire.assertComplete()
  apiA.assertComplete()
  apiB.assertComplete()
})

test("leaving and returning to the admin route preserves the document session but not old listing state", async ({
  page,
  context,
  baseURL,
}) => {
  const tokens = syntheticTokens()
  const before = [student(501, { fullName: "Before Navigation Student" })]
  const pending = [student(502, { fullName: "Pending Incremental Student" })]
  const fresh = [student(503, { fullName: "After Return Student" })]
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: tokens.AccessToken,
    body: studentsPage(before, CURSOR_TWO),
  })
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({
    cursor: CURSOR_TWO,
    accessToken: tokens.AccessToken,
    hold,
    body: studentsPage(pending, null),
  })
  api.expect({
    cursor: null,
    accessToken: tokens.AccessToken,
    body: studentsPage(fresh, null),
  })
  const wire = await signIn(page, context, baseURL!, tokens)
  await viewStudents(page)
  await expect(page.getByText(before[0].fullName, { exact: true })).toBeVisible()
  const documentId = await page.evaluate(() => {
    const id = crypto.randomUUID()
    Reflect.set(window, "__adminDocument", id)
    return id
  })
  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()

  // Real application link away from the route.
  await page.getByRole("link", { name: "Back to playground", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()

  // SPA history navigation back into the route. This is not BFCache evidence;
  // actual BFCache restoration remains the mandatory P5-08 gate.
  await page.goBack()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(before[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(pending[0].fullName, { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, "__adminDocument"))).toBe(documentId)
  expect(api.requests.map((request) => request.cursor)).toEqual([null, CURSOR_TWO, null])
  expect(api.tokenMatches).toEqual([true, true, true])

  // The retired route's pending work cannot repopulate the new listing.
  release()
  await page.waitForTimeout(250)
  await expect(page.getByText(pending[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()
  wire.assertComplete()
  api.assertComplete()
})

test("an application-triggered protected GET without a mock is aborted and recorded on the real admin document", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "block" })
  const { unexpected } = await installNetworkGuard(context, baseURL!)
  await installStorageAudit(context)
  const wire = await mockCognito(context, baseURL!)
  wire.signIn({ AuthenticationResult: syntheticTokens() })
  const page = await context.newPage()
  try {
    await page.goto("/login")
    await fillSignIn(page)
    await page.getByRole("button", { name: "Sign In", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()

    await page.getByRole("link", { name: "View Students", exact: true }).click()
    await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
    await expect(page.getByText(/Could not reach the service/)).toBeVisible()
    await expect(page.getByRole("table")).toHaveCount(0)
    // A failed initial request publishes no records; the count remains zero.
    await expect(page.getByText("0 records loaded · Not a total student count")).toBeVisible()
    expect(unexpected).toEqual([
      `GET ${new URL(baseURL!).origin}${PROTECTED_ADMIN_PATHNAME} [api:protected]`,
    ])
    await assertStorageIsolation(page)
    wire.assertComplete()
  } finally {
    await context.close()
  }
})

test("exact bearer expectations reject ID, refresh, old, missing and mismatched credentials", async ({
  page,
  baseURL,
}) => {
  const original = syntheticTokens()
  const replacement = syntheticTokens({ drift: 15, omitRefresh: true })
  expect(original.AccessToken === replacement.AccessToken).toBe(false)
  const api = await mockAdminStudents(page, baseURL!)
  await page.goto(PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()

  const probe = async (authorization: string | null, expected: string) => {
    api.expect({ cursor: null, accessToken: expected, body: studentsPage([], null) })
    return page.evaluate(
      async ({ auth }) => {
        try {
          const response = await fetch("/admin/students?limit=20", {
            headers: auth === null ? {} : { authorization: auth },
          })
          return response.ok ? "fulfilled" : `status-${response.status}`
        } catch {
          return "blocked"
        }
      },
      { auth: authorization },
    )
  }

  expect(await probe(`Bearer ${original.IdToken}`, replacement.AccessToken)).toBe("blocked")
  expect(await probe(`Bearer ${original.RefreshToken}`, replacement.AccessToken)).toBe("blocked")
  expect(await probe(`Bearer ${original.AccessToken}`, replacement.AccessToken)).toBe("blocked")
  expect(await probe(null, replacement.AccessToken)).toBe("blocked")
  expect(await probe(`Bearer ${replacement.AccessToken}`, original.AccessToken)).toBe("blocked")
  expect(await probe(`Bearer ${replacement.AccessToken}`, replacement.AccessToken)).toBe(
    "fulfilled",
  )

  expect(api.contractViolations()).toEqual([
    "authorization-exact",
    "authorization-exact",
    "authorization-exact",
    "authorization",
    "authorization-exact",
  ])
  expect(api.tokenMatches).toEqual([false, false, false, false, false, true])
  expect(api.requests.map((request) => request.cursor)).toEqual([
    null,
    null,
    null,
    null,
    null,
    null,
  ])
})
