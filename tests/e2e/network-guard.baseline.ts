import type { BrowserContext, Route } from "@playwright/test"

/**
 * Test-only historical harness.
 *
 * This is the exact default-deny handler that lived in `tests/e2e/fixtures.ts`
 * at commit `eb01aa857ed3809eeb38c8ab1e8111468736098a` (the pre-F-02 baseline
 * named by P5-06.5a). It exists only to compare redirect behavior against the
 * current committed guard; it is never imported by application code and never
 * replaces the current guard.
 */
export async function installBaselineGuard(
  context: Pick<BrowserContext, "route">,
  baseURL: string,
): Promise<{ unexpected: string[] }> {
  const unexpected: string[] = []

  await context.route(/^https?:\/\//, async (route: Route) => {
    const url = new URL(route.request().url())
    const isApiPath = /^\/(students|health|admin)(\/|$)/.test(url.pathname)

    if (url.origin === baseURL && !isApiPath) {
      await route.fallback()
      return
    }

    // Page-level mocks take priority. Anything reaching this fallback is
    // unexpected: never let a missing mock contact AWS (or any live host).
    unexpected.push(`${route.request().method()} ${url.origin}${url.pathname}`)
    await route.abort("blockedbyclient")
  })

  return { unexpected }
}
