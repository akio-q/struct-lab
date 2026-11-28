import type { BrowserContext, Page } from "@playwright/test"
import { createHash } from "node:crypto"
import { expect } from "./fixtures"
import {
  passwordChallenge,
  srpChallenge,
  SYNTHETIC_EMAIL,
  SYNTHETIC_PASSWORD,
  syntheticTokens,
} from "../../src/test/cognito-fixtures"

export { passwordChallenge, srpChallenge, SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD, syntheticTokens }

type Body = {
  ClientId?: string
  AuthFlow?: string
  ChallengeName?: string
  AuthParameters?: Record<string, unknown>
  ChallengeResponses?: Record<string, unknown>
  Session?: string
}
type Reply = { body: object; status?: number }

/** Exact endpoint + FIFO operation fixtures. Unmatched traffic never falls through to AWS. */
export async function mockCognito(context: BrowserContext, origin: string) {
  const queue: {
    action: string
    reply: () => Reply | Promise<Reply>
    inspect?: (body: Body) => void
  }[] = []
  const operations: string[] = []
  const unmatched: string[] = []
  await context.route("https://cognito-idp.eu-north-1.amazonaws.com/", async (route) => {
    const request = route.request()
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type,x-amz-target,x-amz-user-agent,cache-control",
      vary: "Origin",
    }
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors })
      return
    }
    const body = request.postDataJSON() as Body
    const operation = request.headers()["x-amz-target"]?.split(".").at(-1) ?? "unknown"
    const action = `${operation}:${body.AuthFlow ?? body.ChallengeName ?? ""}`
    const fixture = queue.shift()
    if (
      request.method() !== "POST" ||
      body.ClientId !== "syntheticClient123" ||
      fixture?.action !== action
    ) {
      unmatched.push(action)
      await route.abort("blockedbyclient")
      return
    }
    operations.push(action)
    fixture.inspect?.(body)
    const reply = await fixture.reply()
    await route.fulfill({
      status: reply.status ?? 200,
      contentType: "application/x-amz-json-1.1",
      headers: cors,
      body: JSON.stringify(reply.body),
    })
  })
  return {
    operations,
    enqueue(
      action: string,
      body: object | (() => Reply | Promise<Reply>),
      status = 200,
      inspect?: (body: Body) => void,
    ) {
      queue.push({
        action,
        reply:
          typeof body === "function"
            ? (body as () => Reply | Promise<Reply>)
            : () => ({ body, status }),
        inspect,
      })
    },
    signIn(body: object = { AuthenticationResult: syntheticTokens() }) {
      queue.push({
        action: "InitiateAuth:USER_SRP_AUTH",
        reply: () => ({ body: srpChallenge() }),
        inspect: (body) => {
          expect(body.AuthParameters?.USERNAME === SYNTHETIC_EMAIL).toBe(true)
          expect(typeof body.AuthParameters?.SRP_A).toBe("string")
          expect(body.AuthParameters?.PASSWORD).toBeUndefined()
        },
      })
      queue.push({ action: "RespondToAuthChallenge:PASSWORD_VERIFIER", reply: () => ({ body }) })
    },
    assertComplete() {
      expect(unmatched, "Unmatched Cognito traffic was blocked").toEqual([])
      expect(queue.length, "Every synthetic Cognito fixture must be consumed").toBe(0)
      expect(operations.some((operation) => /DEVICE|ConfirmDevice/.test(operation))).toBe(false)
    },
  }
}

export async function fillSignIn(page: Page) {
  await page.getByLabel("Password", { exact: true }).waitFor()
  if (!storageBaselines.has(page)) await captureStorageBaseline(page)
  await page.getByLabel("Email address", { exact: true }).fill(SYNTHETIC_EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(SYNTHETIC_PASSWORD)
}

const STORAGE_MARKERS = [
  "CognitoIdentityServiceProvider",
  SYNTHETIC_EMAIL,
  "synthetic-refresh-credential",
  "eyJhbGciOiJub25lIn0",
]

/** Keep the key/credential guard, plus key-independent mutation probes armed after hydration. */
export async function installStorageAudit(context: BrowserContext) {
  await context.addInitScript((markers: string[]) => {
    const sensitive = (text: string) =>
      markers.some((marker) => text.includes(marker)) ||
      /cognito|LastAuthUser|accessToken|refreshToken|idToken/i.test(text)
    const audit = { armed: false, events: [] as string[] }
    Object.defineProperty(window, "__authStorageAudit", { value: audit })

    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      const original = Storage.prototype[method]
      Object.defineProperty(Storage.prototype, method, {
        configurable: true,
        value: function (...args: string[]) {
          if (sensitive(args[0]) || (method === "setItem" && sensitive(String(args[1] ?? "")))) {
            audit.events.push(`Storage.${method}`)
            throw new Error("Persistent authentication storage blocked")
          }
          if (audit.armed && method !== "getItem") audit.events.push(`Storage.${method}`)
          return Reflect.apply(original, this, args)
        },
      })
    }

    function probe(target: object, methods: string[], label: string) {
      for (const method of methods) {
        const descriptor = Object.getOwnPropertyDescriptor(target, method)
        if (typeof descriptor?.value !== "function") continue
        const original = descriptor.value
        Object.defineProperty(target, method, {
          ...descriptor,
          value: function (this: unknown, ...args: unknown[]) {
            if (audit.armed) audit.events.push(`${label}.${method}`)
            return Reflect.apply(original, this, args)
          },
        })
      }
    }
    probe(Storage.prototype, ["clear"], "Storage")
    if (typeof IDBFactory !== "undefined")
      probe(IDBFactory.prototype, ["open", "deleteDatabase"], "IndexedDB")
    if (typeof IDBObjectStore !== "undefined")
      probe(IDBObjectStore.prototype, ["add", "put", "delete", "clear"], "IDBObjectStore")
    if (typeof IDBCursor !== "undefined")
      probe(IDBCursor.prototype, ["update", "delete"], "IDBCursor")
    if (typeof CacheStorage !== "undefined")
      probe(CacheStorage.prototype, ["open", "delete"], "CacheStorage")
    if (typeof Cache !== "undefined")
      probe(Cache.prototype, ["put", "add", "addAll", "delete"], "Cache")

    try {
      const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")
      if (descriptor?.set) {
        const original = descriptor.set
        Object.defineProperty(Document.prototype, "cookie", {
          configurable: descriptor.configurable,
          enumerable: descriptor.enumerable,
          get: descriptor.get,
          set(this: Document, value: string) {
            if (sensitive(String(value))) {
              audit.events.push("cookie.set")
              throw new Error("Persistent authentication storage blocked")
            }
            if (audit.armed) audit.events.push("cookie.set")
            original.call(this, value)
          },
        })
      }
    } catch {
      // A browser may expose a non-configurable cookie descriptor; the assertion still checks it.
    }
  }, STORAGE_MARKERS)
}

async function persistentState(page: Page) {
  const browser = await page.evaluate(async () => {
    const audit = Reflect.get(window, "__authStorageAudit") as { armed: boolean; events: string[] }
    if (!audit) throw new Error("Storage audit was not installed")
    const armed = audit.armed
    audit.armed = false // Our own enumeration must not trigger the write/access probes.
    const digest = async (value: string) =>
      Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("")
    const entries = async (storage: Storage) =>
      Promise.all(
        Object.keys(storage)
          .sort()
          .map(async (key) => [key, await digest(storage.getItem(key) ?? "")]),
      )
    const request = <T>(operation: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        operation.onsuccess = () => resolve(operation.result)
        operation.onerror = () => reject(operation.error)
      })
    try {
      const databases =
        typeof indexedDB !== "undefined" && indexedDB.databases
          ? await Promise.all(
              (await indexedDB.databases())
                .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
                .map(async (info) => {
                  const database = await request(indexedDB.open(info.name!))
                  try {
                    const stores = await Promise.all(
                      Array.from(database.objectStoreNames).map(async (name) => {
                        const store = database.transaction(name, "readonly").objectStore(name)
                        const [keys, values] = await Promise.all([
                          request(store.getAllKeys()),
                          request(store.getAll()),
                        ])
                        return [name, await digest(JSON.stringify([keys, values]))]
                      }),
                    )
                    return { name: info.name, version: info.version, stores }
                  } finally {
                    database.close()
                  }
                }),
            )
          : "unsupported"
      const cacheEntries =
        typeof caches !== "undefined"
          ? await Promise.all(
              (await caches.keys()).sort().map(async (name) => {
                const cache = await caches.open(name)
                const entries = await Promise.all(
                  (await cache.keys()).map(async (key) => {
                    const response = await cache.match(key)
                    return [
                      key.url,
                      await digest(
                        JSON.stringify([
                          response?.status,
                          response ? Array.from(response.headers) : [],
                          response ? await response.text() : "",
                        ]),
                      ),
                    ]
                  }),
                )
                return { name, entries }
              }),
            )
          : "unsupported"
      return {
        local: await entries(localStorage),
        session: await entries(sessionStorage),
        databases,
        caches: cacheEntries,
      }
    } finally {
      audit.armed = armed
    }
  })
  // Includes HttpOnly cookies and cookies at other origins in this isolated context.
  const cookies = (await page.context().cookies())
    .map(({ value, ...metadata }) => ({
      ...metadata,
      digest: createHash("sha256").update(value).digest("hex"),
    }))
    .sort((a, b) => `${a.domain}${a.path}${a.name}`.localeCompare(`${b.domain}${b.path}${b.name}`))
  return { ...browser, cookies }
}

const storageBaselines = new WeakMap<Page, Awaited<ReturnType<typeof persistentState>>>()

/** Capture AFTER framework hydration, BEFORE authentication. Never reset it after an auth action. */
export async function captureStorageBaseline(page: Page) {
  storageBaselines.set(page, await persistentState(page))
  await page.evaluate(() => {
    const audit = Reflect.get(window, "__authStorageAudit") as { armed: boolean }
    audit.armed = true
  })
}

export async function assertStorageIsolation(page: Page) {
  const baseline = storageBaselines.get(page)
  expect(baseline, "Capture a storage baseline before authentication").toBeDefined()
  const events = await page.evaluate(
    () => (Reflect.get(window, "__authStorageAudit") as { events: string[] }).events,
  )
  expect(
    events,
    "No persistent writes during authentication, even under neutral keys or write-then-delete",
  ).toEqual([])
  expect(
    await persistentState(page),
    "Persistent stores must match the pre-authentication baseline",
  ).toEqual(baseline)
}

export async function assertContextStorageIsolation(context: BrowserContext) {
  for (const page of context.pages())
    if (storageBaselines.has(page)) await assertStorageIsolation(page)
}
