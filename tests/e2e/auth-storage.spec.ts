import { test, expect } from "./fixtures"
import { assertStorageIsolation, captureStorageBaseline, installStorageAudit } from "./auth-support"

test.beforeEach(async ({ page, context }) => {
  await installStorageAudit(context)
  await page.goto("/login")
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible()
})

for (const store of [
  "localStorage",
  "sessionStorage",
  "cookies",
  "IndexedDB",
  "Cache Storage",
] as const) {
  test(`storage audit detects neutral-key writes and deletion in ${store}`, async ({ page }) => {
    await captureStorageBaseline(page)
    await page.evaluate(async (store) => {
      if (store === "localStorage" || store === "sessionStorage") {
        window[store].setItem("neutral-probe", "synthetic-value")
        window[store].removeItem("neutral-probe")
      } else if (store === "cookies") {
        document.cookie = "neutral-probe=synthetic-value; SameSite=Lax; path=/"
        document.cookie = "neutral-probe=; max-age=0; path=/"
      } else if (store === "IndexedDB") {
        const operation = indexedDB.open("neutral-probe", 1)
        operation.onupgradeneeded = () => operation.result.createObjectStore("items")
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          operation.onsuccess = () => resolve(operation.result)
          operation.onerror = () => reject(operation.error)
        })
        const transaction = database.transaction("items", "readwrite")
        transaction.objectStore("items").put("synthetic-value", "neutral")
        await new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve()
          transaction.onerror = () => reject(transaction.error)
        })
        database.close()
        await new Promise<void>((resolve, reject) => {
          const removal = indexedDB.deleteDatabase("neutral-probe")
          removal.onsuccess = () => resolve()
          removal.onerror = () => reject(removal.error)
        })
      } else {
        const cache = await caches.open("neutral-probe")
        await cache.put(
          new URL("/synthetic-cache-entry", location.origin),
          new Response("synthetic-value"),
        )
        await caches.delete("neutral-probe")
      }
    }, store)
    await expect(assertStorageIsolation(page)).rejects.toThrow(
      "No persistent writes during authentication",
    )
  })
}

test("baseline permits pre-existing framework preferences, but detects direct property writes", async ({
  page,
}) => {
  await page.evaluate(() => {
    localStorage.setItem("framework-preference", "synthetic-choice")
    sessionStorage.setItem("framework-session", "synthetic-choice")
    document.cookie = "framework-choice=synthetic; path=/; SameSite=Lax"
  })
  await captureStorageBaseline(page)
  await assertStorageIsolation(page)
  // Named-property assignment bypasses Storage.setItem: the full snapshot must still catch it.
  await page.evaluate(() => {
    localStorage["neutral-direct-probe"] = "synthetic-value"
  })
  await expect(assertStorageIsolation(page)).rejects.toThrow("Persistent stores must match")
})

test("baseline detects HttpOnly cookies without relying on document.cookie", async ({
  page,
  context,
  baseURL,
}) => {
  await captureStorageBaseline(page)
  await context.addCookies([
    { name: "neutral-probe", value: "synthetic-value", url: baseURL!, httpOnly: true },
  ])
  await expect(assertStorageIsolation(page)).rejects.toThrow("Persistent stores must match")
})
