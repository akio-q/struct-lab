import { expect, test } from "./fixtures"
import { structureTab } from "./helpers"

// Keep these document-hydration cases sequential despite fullyParallel in the config.
test.describe.configure({ mode: "default" })

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`array hydrates without errors with ${reducedMotion} motion`, async ({ page }) => {
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on("console", (message) => {
      // Motion's informational reduced-motion warning is not a hydration error.
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => pageErrors.push(error.message))

    // Do not use openPlayground: it forces reduced motion, including for the control.
    await page.emulateMedia({ reducedMotion })
    // A cold dev navigation can omit the diagnostic. Exercise real document
    // re-entry after a hydrated shell, without sleeps or mocked rendering.
    await page.goto("/")
    await structureTab(page, "Stack").click()
    await expect(structureTab(page, "Stack")).toHaveAttribute("aria-selected", "true")

    const response = await page.goto("/?structure=array")
    expect(response?.ok()).toBe(true)
    await expect(structureTab(page, "Array")).toHaveAttribute("aria-selected", "true")
    // Verify the real document contains the SSR canvas, not just a client mount.
    const serverSlots = await page.evaluate(
      (html) => {
        const document = new DOMParser().parseFromString(html, "text/html")
        return document.querySelectorAll('[data-testid^="array-slot-"]').length
      },
      await response!.text(),
    )
    expect(serverSlots).toBe(4)

    // Prove the shell hydrated without mutating the canvas under investigation.
    await structureTab(page, "Stack").click()
    await expect(structureTab(page, "Stack")).toHaveAttribute("aria-selected", "true")

    expect(pageErrors, "Initial array hydration must not throw page errors").toEqual([])
    expect(consoleErrors, "Initial array hydration must not log console errors").toEqual([])
  })
}
