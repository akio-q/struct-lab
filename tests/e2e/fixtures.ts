import { expect, test as base } from "@playwright/test"

/** All browser traffic must stay local; API calls require an explicit mock. */
export const test = base.extend<{ networkGuard: void }>({
  networkGuard: [
    async ({ context, baseURL }, provide) => {
      const unexpected: string[] = []

      await context.route(/^https?:\/\//, async (route) => {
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

      await provide()

      expect(unexpected, "Unexpected external or unmocked API requests were blocked").toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
