import http from "node:http"
import type { Browser, BrowserContext, Page } from "@playwright/test"
import { expect, test } from "./fixtures"
import { installBaselineGuard } from "./network-guard.baseline"
import { installNetworkGuard } from "./network-guard"
import {
  classifyBrowserRequest,
  describePlaywrightRequest,
  PROTECTED_ADMIN_PATHNAME,
} from "./request-classifier"

type NextWindow = Window & {
  next?: {
    router?: {
      push(href: string): void
      prefetch(href: string): void
    }
  }
}

function classificationLabel(page: Page, baseURL: string, pathname: string): string[] {
  const observed: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== baseURL || url.pathname !== pathname) return
    const classification = classifyBrowserRequest(describePlaywrightRequest(request), {
      applicationOrigin: baseURL,
    })
    const detail =
      classification.kind === "application"
        ? classification.envelope
        : classification.kind === "api"
          ? `api-${classification.endpoint}`
          : classification.reason
    observed.push(`${request.resourceType()}:${classification.kind}:${detail}`)
  })
  return observed
}

async function pushToProtectedRoute(page: Page, baseURL: string) {
  // Wait for the real application router, then issue exactly one navigation.
  // The previous expect.poll re-invoked push on every sample, which could
  // overlap navigations and make request evidence ambiguous.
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
    ;(window as NextWindow).next?.router?.push(href)
  }, PROTECTED_ADMIN_PATHNAME)
  await page.waitForURL(new RegExp(`${PROTECTED_ADMIN_PATHNAME}$`))
  await rsc
}

test("real document navigation to the protected pathname is application traffic", async ({
  page,
  baseURL,
}) => {
  const observed = classificationLabel(page, baseURL!, PROTECTED_ADMIN_PATHNAME)

  const response = await page.goto(PROTECTED_ADMIN_PATHNAME)

  // The application route exists as of P5-06.4; a real document navigation
  // exercises the exact pathname envelope.
  expect(response?.status()).toBe(200)
  await expect(page).toHaveURL(new RegExp(`${PROTECTED_ADMIN_PATHNAME}$`))
  await expect(page.getByRole("heading", { level: 1, name: "Students" })).toBeVisible()
  expect(observed).toContain("document:application:document")
})

test("real client RSC navigation to the protected pathname is application traffic", async ({
  page,
  baseURL,
}) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()
  const observed = classificationLabel(page, baseURL!, PROTECTED_ADMIN_PATHNAME)

  await pushToProtectedRoute(page, baseURL!)
  await page.waitForURL(new RegExp(`${PROTECTED_ADMIN_PATHNAME}$`))

  expect(observed.some((entry) => entry === "fetch:application:rsc")).toBe(true)
})

test("development prefetch is disabled by Next.js, so production prefetch stays pending", async ({
  page,
  baseURL,
}) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1, name: "Structure Playground" })).toBeVisible()
  const observed = classificationLabel(page, baseURL!, PROTECTED_ADMIN_PATHNAME)

  await page.evaluate((href) => {
    ;(window as NextWindow).next?.router?.prefetch(href)
  }, PROTECTED_ADMIN_PATHNAME)

  // Next.js 16.4.6 returns null from createPrefetchURL in development
  // (app-router-utils.js: "Don't prefetch during development"). Production
  // prefetch envelopes are covered by synthetic classifier tests and remain
  // required in P5-06.4/P5-06.5 against a real production build.
  await page.waitForTimeout(500)
  expect(observed).toEqual([])
})

test("a page-level API mock handles API fetches but falls through for navigation", async ({
  page,
  baseURL,
}) => {
  const handled: string[] = []

  await page.route(`**${PROTECTED_ADMIN_PATHNAME}*`, async (route) => {
    const classification = classifyBrowserRequest(describePlaywrightRequest(route.request()), {
      applicationOrigin: baseURL!,
    })
    if (classification.kind === "application") {
      await route.fallback()
      return
    }

    handled.push(classification.kind === "api" ? classification.endpoint : classification.reason)
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [], nextCursor: null }),
    })
  })

  await page.goto("/")

  const body = await page.evaluate(async () => {
    const response = await fetch("/admin/students", {
      headers: { authorization: "Bearer synthetic" },
    })
    return (await response.json()) as unknown
  })

  expect(body).toEqual({ items: [], nextCursor: null })
  expect(handled).toEqual(["protected"])

  await pushToProtectedRoute(page, baseURL!)
  await page.waitForURL(new RegExp(`${PROTECTED_ADMIN_PATHNAME}$`))

  // The navigation request fell through; only the synthetic API fetch was fulfilled.
  expect(handled).toEqual(["protected"])
})

async function isolatedPage(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" })
  const { unexpected } = await installNetworkGuard(context, baseURL)
  const page = await context.newPage()
  await page.goto("/")
  return { context, page, unexpected }
}

test("an unmocked protected API fetch is blocked and recorded", async ({ browser, baseURL }) => {
  const { context, page, unexpected } = await isolatedPage(browser, baseURL!)

  const outcome = await page.evaluate(async () => {
    try {
      await fetch("/admin/students", { headers: { authorization: "Bearer synthetic" } })
      return "fulfilled"
    } catch {
      return "blocked"
    }
  })

  expect(outcome).toBe("blocked")
  expect(unexpected).toEqual(["GET http://localhost:3000/admin/students [api:protected]"])
  await context.close()
})

test("an unmocked public API request is blocked and recorded", async ({ browser, baseURL }) => {
  const { context, page, unexpected } = await isolatedPage(browser, baseURL!)

  const outcome = await page.evaluate(async () => {
    try {
      await fetch("/students", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: "Synthetic", group: "SYN-01" }),
      })
      return "fulfilled"
    } catch {
      return "blocked"
    }
  })

  expect(outcome).toBe("blocked")
  expect(unexpected).toEqual(["POST http://localhost:3000/students [api:public]"])
  await context.close()
})

test("external navigation is blocked even with navigation-looking metadata", async ({
  browser,
  baseURL,
}) => {
  const { context, page, unexpected } = await isolatedPage(browser, baseURL!)

  const outcome = await page
    .goto("https://example.invalid/admin/students", { waitUntil: "commit" })
    .then(
      () => "loaded",
      () => "blocked",
    )

  expect(outcome).toBe("blocked")
  expect(unexpected).toEqual([
    "GET https://example.invalid/admin/students [unexpected:external-origin]",
  ])
  await context.close()
})

test("local redirect probe records the Playwright redirect-interception limitation", async ({
  browser,
  baseURL,
}) => {
  let targetHits = 0
  const target = http.createServer((_request, response) => {
    targetHits += 1
    response.setHeader("access-control-allow-origin", "*")
    response.end("synthetic")
  })
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve))

  const address = target.address()
  if (address === null || typeof address === "string") throw new Error("No local target address")
  const targetUrl = `http://127.0.0.1:${address.port}/target`

  const context = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "block" })
  try {
    const { unexpected } = await installNetworkGuard(context, baseURL!)
    await context.route("**/synthetic-redirect", (route) =>
      route.fulfill({ status: 302, headers: { location: targetUrl } }),
    )
    const page = await context.newPage()
    await page.goto("/")

    const outcome = await page.evaluate(async () => {
      try {
        await fetch("/synthetic-redirect")
        return "followed"
      } catch {
        return "blocked"
      }
    })

    // Playwright documents that a route handler is only called for the first
    // URL of a redirect. The browser followed the synthetic redirect to a
    // local-only target, so context-level routing is not a universal network
    // sandbox. No AWS or other live host is involved.
    expect(outcome).toBe("followed")
    expect(targetHits).toBe(1)
    expect(unexpected.some((entry) => entry.includes("127.0.0.1"))).toBe(false)
  } finally {
    await context.close()
    await new Promise<void>((resolve) => target.close(() => resolve()))
  }
})

type GuardVariant = "baseline" | "current"

async function installVariantGuard(
  context: BrowserContext,
  baseURL: string,
  variant: GuardVariant,
) {
  return variant === "baseline"
    ? installBaselineGuard(context, baseURL)
    : installNetworkGuard(context, baseURL)
}

async function loopbackRedirectOutcome(browser: Browser, baseURL: string, variant: GuardVariant) {
  let targetHits = 0
  const target = http.createServer((_request, response) => {
    targetHits += 1
    response.setHeader("access-control-allow-origin", "*")
    response.end("synthetic")
  })
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve))
  const address = target.address()
  if (address === null || typeof address === "string") throw new Error("No local target address")
  const targetUrl = `http://127.0.0.1:${address.port}/target`

  const context = await browser.newContext({ baseURL, serviceWorkers: "block" })
  try {
    const { unexpected } = await installVariantGuard(context, baseURL, variant)
    await context.route("**/synthetic-redirect", (route) =>
      route.fulfill({ status: 302, headers: { location: targetUrl } }),
    )
    const page = await context.newPage()
    await page.goto("/")
    const outcome = await page.evaluate(async () => {
      try {
        await fetch("/synthetic-redirect")
        return "followed"
      } catch {
        return "blocked"
      }
    })
    return { outcome, targetHits, unexpected: [...unexpected] }
  } finally {
    await context.close()
    await new Promise<void>((resolve) => target.close(() => resolve()))
  }
}

test("redirect interception is unchanged between the pre-F-02 baseline and the current guard", async ({
  browser,
  baseURL,
}) => {
  const baseline = await loopbackRedirectOutcome(browser, baseURL!, "baseline")
  const current = await loopbackRedirectOutcome(browser, baseURL!, "current")

  // Both guards intercept only the first URL of the synthetic redirect; the
  // loopback target receives one request and no unexpected entry is recorded.
  expect(baseline).toEqual({ outcome: "followed", targetHits: 1, unexpected: [] })
  expect(current).toEqual(baseline)
})

test("F-02 only adds the legitimate admin application envelope, not redirect escape", async ({
  browser,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  const results: { variant: GuardVariant; status: string; unexpected: string[] }[] = []
  for (const variant of ["baseline", "current"] as const) {
    const context = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "block" })
    try {
      const { unexpected } = await installVariantGuard(context, baseURL!, variant)
      const page = await context.newPage()
      const status = await page.goto(PROTECTED_ADMIN_PATHNAME).then(
        (response) => `status-${response?.status()}`,
        () => "blocked",
      )
      results.push({ variant, status, unexpected: [...unexpected] })
    } finally {
      await context.close()
    }
  }

  // The old guard treated the admin document as an API path and blocked it.
  // The current guard permits only the legitimate application envelope; its
  // redirect limitation is identical to the baseline above.
  expect(results).toEqual([
    {
      variant: "baseline",
      status: "blocked",
      unexpected: [`GET ${origin}${PROTECTED_ADMIN_PATHNAME}`],
    },
    { variant: "current", status: "status-200", unexpected: [] },
  ])
})
