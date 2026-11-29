import { test, expect } from "./fixtures"
import { fillSignIn, installStorageAudit, assertContextStorageIsolation } from "./auth-support"

test.beforeEach(async ({ context }) => {
  await installStorageAudit(context)
})
test.afterEach(async ({ context }) => {
  await assertContextStorageIsolation(context)
})

test("SPA link cancellation preserves values; keyboard acceptance clears them on unmount", async ({
  page,
}) => {
  await page.goto("/login")
  await fillSignIn(page)
  const documentId = await page.evaluate(() => {
    Reflect.set(window, "__navigationDocument", crypto.randomUUID())
    return Reflect.get(window, "__navigationDocument")
  })
  const dialogs: string[] = []
  let accept = false
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type())
    if (accept) await dialog.accept()
    else await dialog.dismiss()
  })
  const link = page.getByRole("link", { name: "Back to playground", exact: true }).first()
  await link.click()
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveValue("")
  expect(dialogs).toEqual(["confirm"])
  accept = true
  await link.focus()
  await page.keyboard.press("Enter")
  await expect(
    page.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  expect(dialogs).toEqual(["confirm", "confirm"])
  await page.goBack()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  expect(await page.evaluate(() => Reflect.get(window, "__navigationDocument"))).toBe(documentId)
  // Next's same-document history has no supported cancellable hook here. Unmount still clears.
  await fillSignIn(page)
  await page.goForward()
  await expect(
    page.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  expect(dialogs).toEqual(["confirm", "confirm"])
})

test("full-document links use exactly one native warning; cancellation retains values", async ({
  page,
}) => {
  await page.goto("/login")
  await fillSignIn(page)
  await page.evaluate(() => {
    const link = document.createElement("a")
    link.href = "/?synthetic-document-departure=1"
    link.textContent = "Synthetic document destination"
    document.body.append(link)
  })
  const dialogs: string[] = []
  let accept = false
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type())
    if (accept) await dialog.accept()
    else await dialog.dismiss()
  })
  const link = page.getByRole("link", { name: "Synthetic document destination" })
  await link.click()
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveValue("")
  expect(dialogs).toEqual(["beforeunload"])
  accept = true
  await link.click()
  await expect(
    page.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  expect(dialogs).toEqual(["beforeunload", "beforeunload"])
  await page.goBack()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
})

test("a subsequently cancelled SPA departure cannot suppress a later reload warning", async ({
  page,
}) => {
  await page.goto("/login")
  await fillSignIn(page)
  await page.evaluate(() => {
    window.addEventListener("structlab:auth-client-navigation", (event) => event.preventDefault(), {
      once: true,
    })
  })
  const dialogs: string[] = []
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type())
    await dialog.accept()
  })
  await page.getByRole("link", { name: "Back to playground", exact: true }).first().click()
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveValue("")
  await page.reload()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  expect(dialogs).toEqual(["confirm", "beforeunload"])
})

test("real document Back/Forward warns once and clears values after accepted departure", async ({
  page,
}) => {
  await page.goto("/?synthetic-history=1")
  await page.goto("/login")
  await fillSignIn(page)
  const dialogs: string[] = []
  let accept = false
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type())
    if (accept) await dialog.accept()
    else await dialog.dismiss()
  })
  await page.evaluate(() => history.back())
  await expect.poll(() => dialogs.length).toBe(1)
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveValue("")
  accept = true
  await page.evaluate(() => history.back())
  await expect(
    page.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  await page.goForward()
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  expect(dialogs).toEqual(["beforeunload", "beforeunload"])
})

test("modified clicks and new-tab links leave the original form untouched without a warning", async ({
  page,
  context,
}) => {
  await page.goto("/login")
  await fillSignIn(page)
  const dialogs: string[] = []
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type())
    await dialog.dismiss()
  })
  const link = page.getByRole("link", { name: "Back to playground", exact: true }).first()
  const popup = context.waitForEvent("page")
  await link.click({ modifiers: ["ControlOrMeta"] })
  const tab = await popup
  await expect(
    tab.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  await tab.close()
  await link.evaluate((element) => element.setAttribute("target", "_blank"))
  const newTab = context.waitForEvent("page")
  await link.click()
  const other = await newTab
  await expect(
    other.getByRole("tabpanel", { name: "Array", exact: true }).getByTestId("array-canvas"),
  ).toBeVisible()
  await other.close()
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveValue("")
  expect(dialogs).toEqual([])
})
