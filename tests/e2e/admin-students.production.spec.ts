import { Buffer } from "node:buffer"
import type { BrowserContext, Page, Request, Response } from "@playwright/test"
import { test, expect } from "./fixtures"
import {
  assertContextStorageIsolation,
  fillSignIn,
  installStorageAudit,
  mockCognito,
  syntheticTokens,
} from "./auth-support"
import { mockAdminStudents, PROTECTED_ADMIN_PATHNAME, student, studentsPage } from "./admin-support"
import { classifyBrowserRequest, describePlaywrightRequest } from "./request-classifier"

type Wire = Awaited<ReturnType<typeof mockCognito>>
type Tokens = ReturnType<typeof syntheticTokens>
type ApplicationKind = "document" | "rsc-navigation" | "rsc-prefetch"

type NextRouterWindow = Window & {
  next?: {
    router?: {
      push(href: string): void
      prefetch(href: string): void
    }
  }
}

interface ApplicationObservation {
  readonly kind: ApplicationKind
  readonly status: number
  readonly contentType: string
  readonly bodyBytes: number
  readonly body: string
  readonly readError: string | null
}

async function submitSignIn(page: Page) {
  await fillSignIn(page)
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
}

async function signIn(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  tokens: Tokens = syntheticTokens(),
): Promise<Wire> {
  const wire = await mockCognito(context, baseURL)
  wire.signIn({ AuthenticationResult: tokens })
  await page.goto("/login")
  await submitSignIn(page)
  return wire
}

function isPrefetchRequest(request: Request): boolean {
  const headers = request.headers()
  return (
    headers["next-router-prefetch"] !== undefined ||
    headers["next-router-segment-prefetch"] !== undefined
  )
}

/**
 * Read a real Next.js response body. A read failure is recorded, never
 * converted into a successful empty string; the caller must fail on it.
 */
async function observeApplicationResponse(
  response: Response,
  kind: ApplicationKind,
): Promise<ApplicationObservation> {
  const status = response.status()
  const contentType = response.headers()["content-type"] ?? ""
  try {
    const body = await response.body()
    return {
      kind,
      status,
      contentType,
      bodyBytes: body.byteLength,
      body: body.toString("utf8"),
      readError: null,
    }
  } catch {
    return { kind, status, contentType, bodyBytes: 0, body: "", readError: "body-read-failed" }
  }
}

/**
 * Classifier-aware collector for real application document/RSC/prefetch
 * responses to the protected pathname. Protected API responses are counted
 * separately and their bodies are never read here.
 */
function collectApplicationResponses(page: Page, applicationOrigin: string) {
  const pending: Promise<void>[] = []
  const observations: ApplicationObservation[] = []
  const apiResponses: string[] = []
  const unverified: string[] = []

  page.on("response", (response) => {
    const request = response.request()
    let url: URL
    try {
      url = new URL(request.url())
    } catch {
      return
    }
    if (url.origin !== applicationOrigin || url.pathname !== PROTECTED_ADMIN_PATHNAME) return
    const classification = classifyBrowserRequest(describePlaywrightRequest(request), {
      applicationOrigin,
    })
    if (classification.kind === "api") {
      apiResponses.push(classification.endpoint)
      return
    }
    if (classification.kind !== "application") {
      unverified.push(classification.reason)
      return
    }
    if (classification.envelope !== "document" && classification.envelope !== "rsc") {
      unverified.push("unexpected-application-envelope")
      return
    }
    const kind: ApplicationKind =
      classification.envelope === "document"
        ? "document"
        : isPrefetchRequest(request)
          ? "rsc-prefetch"
          : "rsc-navigation"
    pending.push(
      observeApplicationResponse(response, kind).then((observation) => {
        observations.push(observation)
      }),
    )
  })

  return {
    observations,
    apiResponses,
    unverified,
    count(kind: ApplicationKind) {
      return observations.filter((observation) => observation.kind === kind).length
    },
    async settle() {
      await Promise.all(pending)
    },
  }
}

async function prefetchClientRoute(page: Page, pathname: string) {
  await page.waitForFunction(() => {
    const next = Reflect.get(window, "next") as { router?: { prefetch?: unknown } } | undefined
    return typeof next?.router?.prefetch === "function"
  })
  await page.evaluate((target) => {
    ;(window as NextRouterWindow).next?.router?.prefetch(target)
  }, pathname)
}

async function pushClientRoute(page: Page, pathname: string) {
  await page.waitForFunction(() => {
    const next = Reflect.get(window, "next") as { router?: { push?: unknown } } | undefined
    return typeof next?.router?.push === "function"
  })
  await page.evaluate((target) => {
    ;(window as NextRouterWindow).next?.router?.push(target)
  }, pathname)
  await page.waitForURL((url) => url.pathname === pathname)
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
  const tokens = syntheticTokens()
  const privacy = {
    name: "PRIVACY-SYNTHETIC-NAME-4f1c",
    group: "PRIVACY-SYNTHETIC-GROUP-8a2d",
    studentId: "00000000-0000-4000-8000-00000000f1c1",
    cursor: "privacy-opaque-cursor-9b7e",
  }
  const rows = [
    student(901, {
      studentId: privacy.studentId,
      fullName: privacy.name,
      group: privacy.group,
    }),
  ]
  const protectedMarkers = [
    privacy.name,
    privacy.group,
    privacy.studentId,
    privacy.cursor,
    tokens.AccessToken,
    tokens.IdToken,
    tokens.RefreshToken,
    "teacherHint",
  ].filter((marker): marker is string => typeof marker === "string")

  // Strict anonymous document validation: real origin, intended pathname,
  // document classification, status, content type and a consumed nonempty body.
  const documentResponse = await page.goto(PROTECTED_ADMIN_PATHNAME)
  expect(documentResponse).not.toBeNull()
  expect(
    classifyBrowserRequest(describePlaywrightRequest(documentResponse!.request()), {
      applicationOrigin: baseURL!,
    }),
  ).toEqual({ kind: "application", envelope: "document" })
  expect(documentResponse!.status()).toBe(200)
  const documentContentType = documentResponse!.headers()["content-type"] ?? ""
  expect(documentContentType).toMatch(/^text\/html\b/)
  // A failed read rejects this awaited promise and fails the test.
  const html = await documentResponse!.text()
  expect(html.length).toBeGreaterThan(0)
  for (const marker of protectedMarkers) {
    expect(html.includes(marker), "anonymous document must not contain a protected marker").toBe(
      false,
    )
  }
  expect(html.includes("<table")).toBe(false)
  expect(html.includes("records loaded")).toBe(false)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)

  const collector = collectApplicationResponses(page, baseURL!)
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: tokens.AccessToken,
    body: studentsPage(rows, privacy.cursor),
  })
  const wire = await signIn(page, context, baseURL!, tokens)

  // Genuine production prefetch through the installed router. If Link already
  // prefetched, this call is a no-op and the recorded response still counts.
  await prefetchClientRoute(page, PROTECTED_ADMIN_PATHNAME)
  await expect.poll(() => collector.count("rsc-prefetch"), { timeout: 10_000 }).toBeGreaterThan(0)
  // Protected GET traffic stays zero before route activation.
  expect(api.requests).toEqual([])

  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByText(privacy.name, { exact: true })).toBeVisible()
  await expect(page.getByText("1 records loaded · Not a total student count")).toBeVisible()

  await collector.settle()
  const prefetch = collector.observations.filter((entry) => entry.kind === "rsc-prefetch")
  const navigation = collector.observations.filter((entry) => entry.kind === "rsc-navigation")
  const documents = collector.observations.filter((entry) => entry.kind === "document")
  expect(prefetch.length).toBeGreaterThan(0)
  // The View Students link must be a client RSC navigation, not a new document.
  expect(documents).toEqual([])
  // The installed router may satisfy navigation from the prefetched payload.
  // Do not require extra network traffic it correctly does not make.
  const navigationClass =
    navigation.length > 0 ? "observed-navigation-response" : "satisfied-from-cached-prefetch"
  if (navigation.length === 0) expect(prefetch.length).toBeGreaterThan(0)

  const rscObservations = [...prefetch, ...navigation]
  expect(rscObservations.length).toBeGreaterThan(0)
  for (const observation of rscObservations) {
    expect(observation.readError, `${observation.kind} body read`).toBeNull()
    expect(observation.status, `${observation.kind} status`).toBe(200)
    expect(observation.contentType, `${observation.kind} content type`).toMatch(
      /^text\/x-component\b/,
    )
    expect(observation.bodyBytes, `${observation.kind} body length`).toBeGreaterThan(0)
    for (const marker of protectedMarkers) {
      expect(
        observation.body.includes(marker),
        `${observation.kind} must not contain a protected marker`,
      ).toBe(false)
    }
  }
  expect(collector.unverified).toEqual([])

  await testInfo.attach("production-admin-response-evidence", {
    body: JSON.stringify({
      document: {
        status: documentResponse!.status(),
        contentType: documentContentType,
        bodyBytes: Buffer.byteLength(html),
      },
      prefetch: prefetch.map((entry) => ({
        status: entry.status,
        contentType: entry.contentType,
        bodyBytes: entry.bodyBytes,
      })),
      navigation: navigation.map((entry) => ({
        status: entry.status,
        contentType: entry.contentType,
        bodyBytes: entry.bodyBytes,
      })),
      navigationClass,
      protectedMarkerCount: protectedMarkers.length,
      protectedMarkersAbsent: true,
      apiRequestCount: api.requests.length,
      unverifiedResponseClasses: collector.unverified.length,
    }),
    contentType: "application/json",
  })
  wire.assertComplete()
  api.assertComplete()
})

test("production admin hydration exposes no development indicator", async ({ page }) => {
  await page.goto(PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  // The server shell renders "Preparing student listing…"; this hydrated
  // status proves the client component has activated in the real DOM.
  await expect(
    page.getByText(
      "Sign in with your administrator-managed teacher account to request the student listing.",
      { exact: true },
    ),
  ).toBeVisible()
  // The development indicator lives in a shadow root under `nextjs-portal`
  // with the accessible button label "Open Next.js Dev Tools". Role and text
  // queries pierce open shadow roots, covering both the host and its
  // accessible text rather than only prerendered HTML.
  await expect(page.locator("nextjs-portal")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Open Next.js Dev Tools" })).toHaveCount(0)
  await expect(page.getByText("Cache disabled", { exact: true })).toHaveCount(0)
  await expect(page.getByText("Cold cache", { exact: true })).toHaveCount(0)
})

test("production Activity: authenticated away and back retires listing state and starts page one", async ({
  page,
  context,
  baseURL,
}) => {
  const tokens = syntheticTokens()
  const cursor = "activity +/= &cursor"
  const first = [student(601, { fullName: "Activity A First Student" })]
  const pending = [student(602, { fullName: "Activity A Pending Student" })]
  const fresh = [student(603, { fullName: "Activity A Fresh Student" })]
  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: tokens.AccessToken,
    body: studentsPage(first, cursor),
  })
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({
    cursor,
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
  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByText(first[0].fullName, { exact: true })).toBeVisible()
  const documentId = await page.evaluate(() => {
    const id = crypto.randomUUID()
    Reflect.set(window, "__activityDocument", id)
    return id
  })

  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()
  await expect.poll(() => api.requests.length, { timeout: 10_000 }).toBe(2)

  // Actual application link away from the route.
  await page.getByRole("link", { name: "Back to playground", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()

  // Ordinary SPA history return in the same document; not BFCache evidence.
  await page.goBack()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(first[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(pending[0].fullName, { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, "__activityDocument"))).toBe(documentId)
  expect(api.requests.map((request) => request.cursor)).toEqual([null, cursor, null])
  expect(api.tokenMatches).toEqual([true, true, true])

  // The retired route's held response cannot publish into the returned listing.
  release()
  await page.waitForTimeout(250)
  await expect(page.getByText(pending[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()

  wire.assertComplete()
  api.assertComplete()
})

test("production Activity: sign-out while the admin route is inactive suppresses content and a replacement session starts page one", async ({
  page,
  context,
  baseURL,
}) => {
  const original = syntheticTokens()
  const replacement = syntheticTokens({ drift: 30 })
  expect(original.AccessToken === replacement.AccessToken).toBe(false)
  const first = [student(701, { fullName: "Activity B Original Student" })]
  const pending = [student(702, { fullName: "Activity B Pending Student" })]
  const fresh = [student(703, { fullName: "Activity B Replacement Student" })]
  const originalCursor = "activity-b-original-cursor"
  const replacementCursor = "activity-b-replacement-cursor"

  const api = await mockAdminStudents(page, baseURL!)
  api.expect({
    cursor: null,
    accessToken: original.AccessToken,
    body: studentsPage(first, originalCursor),
  })
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  api.expect({
    cursor: originalCursor,
    accessToken: original.AccessToken,
    hold,
    body: studentsPage(pending, null),
  })
  api.expect({
    cursor: null,
    accessToken: replacement.AccessToken,
    body: studentsPage(fresh, replacementCursor),
  })

  const wire = await mockCognito(context, baseURL!)
  wire.signIn({ AuthenticationResult: original })
  await page.goto("/login")
  await submitSignIn(page)
  await page.getByRole("link", { name: "View Students", exact: true }).click()
  await expect(page.getByText(first[0].fullName, { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Load More", exact: true }).click()
  await expect(page.getByText("Loading more students…", { exact: true })).toBeVisible()
  await expect.poll(() => api.requests.length, { timeout: 10_000 }).toBe(2)

  // Leave through the real application link; the admin route becomes inactive.
  await page.getByRole("link", { name: "Back to playground", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()

  // Reach the existing session interface client-side and retire the session
  // while the admin route is inactive.
  await pushClientRoute(page, "/login")
  await expect(page.getByRole("heading", { name: "Signed In", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Sign Out", exact: true }).click()
  await expect(page.getByRole("button", { name: "Sign In", exact: true })).toBeVisible()

  // Return to the preserved admin route in the same document.
  await pushClientRoute(page, PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  await expect(
    page.getByText(
      "Sign in with your administrator-managed teacher account to request the student listing.",
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText(/records loaded/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Sign Out", exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Teacher Sign-In", exact: true })).toBeVisible()
  await expect(page.getByText(first[0].fullName, { exact: true })).toHaveCount(0)
  // No protected GET occurs while unauthenticated.
  expect(api.requests.map((request) => request.cursor)).toEqual([null, originalCursor])

  // Establish a different synthetic authenticated session in the same document.
  await pushClientRoute(page, "/login")
  wire.signIn({ AuthenticationResult: replacement })
  await submitSignIn(page)
  await pushClientRoute(page, PROTECTED_ADMIN_PATHNAME)
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByText(first[0].fullName, { exact: true })).toHaveCount(0)
  expect(api.requests.map((request) => request.cursor)).toEqual([null, originalCursor, null])
  expect(api.tokenMatches).toEqual([true, true, true])

  // The retired original session's held response cannot publish into the
  // replacement listing or invalidate the replacement session.
  release()
  await page.waitForTimeout(250)
  await expect(page.getByText(pending[0].fullName, { exact: true })).toHaveCount(0)
  await expect(page.getByText(fresh[0].fullName, { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()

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
