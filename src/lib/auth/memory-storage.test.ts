import type { ICognitoStorage } from "amazon-cognito-identity-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisposableMemoryStorage } from "@/lib/auth/memory-storage"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("DisposableMemoryStorage", () => {
  it("implements the SDK storage contract with void mutations and nullable reads", () => {
    const storage: ICognitoStorage = new DisposableMemoryStorage()

    expect(storage.setItem("synthetic-key", "synthetic-value")).toBeUndefined()
    expect(storage.getItem("synthetic-key")).toBe("synthetic-value")
    expect(storage.setItem("synthetic-key", "replacement")).toBeUndefined()
    expect(storage.getItem("synthetic-key")).toBe("replacement")
    expect(storage.removeItem("synthetic-key")).toBeUndefined()
    expect(storage.getItem("synthetic-key")).toBeNull()
    expect(storage.removeItem("missing")).toBeUndefined()
  })

  it("distinguishes a missing key from a stored empty string", () => {
    const storage = new DisposableMemoryStorage()

    expect(storage.getItem("missing")).toBeNull()
    storage.setItem("empty", "")
    expect(storage.getItem("empty")).toBe("")
    storage.removeItem("empty")
    expect(storage.getItem("empty")).toBeNull()
  })

  it("supports empty keys and object-prototype names as ordinary keys", () => {
    const storage = new DisposableMemoryStorage()

    for (const key of ["", "__proto__", "constructor", "toString"]) {
      expect(storage.getItem(key)).toBeNull()
      storage.setItem(key, "synthetic-value")
      expect(storage.getItem(key)).toBe("synthetic-value")
      storage.removeItem(key)
      expect(storage.getItem(key)).toBeNull()
    }
  })

  it("clears all values idempotently without disposing an active instance", () => {
    const storage = new DisposableMemoryStorage()
    storage.setItem("first", "synthetic-first")
    storage.setItem("second", "synthetic-second")

    expect(storage.clear()).toBeUndefined()
    expect(storage.clear()).toBeUndefined()
    expect(storage.getItem("first")).toBeNull()
    expect(storage.getItem("second")).toBeNull()

    storage.setItem("third", "synthetic-third")
    expect(storage.getItem("third")).toBe("synthetic-third")
  })

  it("keeps separate instances independent, including clear and remove", () => {
    const first = new DisposableMemoryStorage()
    const second = new DisposableMemoryStorage()
    first.setItem("shared-key", "synthetic-first")
    second.setItem("shared-key", "synthetic-second")

    first.removeItem("shared-key")
    expect(second.getItem("shared-key")).toBe("synthetic-second")
    first.setItem("shared-key", "replacement")
    first.clear()
    expect(first.getItem("shared-key")).toBeNull()
    expect(second.getItem("shared-key")).toBe("synthetic-second")
  })

  it("permanently discards all stored values on disposal", () => {
    const storage = new DisposableMemoryStorage()
    storage.setItem("first", "synthetic-first")
    storage.setItem("second", "")

    expect(storage.dispose()).toBeUndefined()
    expect(storage.getItem("first")).toBeNull()
    expect(storage.getItem("second")).toBeNull()
  })

  it("safely ignores writes and mutations after repeated disposal", () => {
    const storage = new DisposableMemoryStorage()
    storage.dispose()
    storage.dispose()

    expect(storage.setItem("late", "synthetic-late")).toBeUndefined()
    expect(storage.removeItem("late")).toBeUndefined()
    expect(storage.clear()).toBeUndefined()
    storage.setItem("late", "synthetic-later")
    storage.dispose()

    expect(storage.getItem("late")).toBeNull()
  })

  it("ignores asynchronous writes queued before disposal", async () => {
    const storage = new DisposableMemoryStorage()
    storage.setItem("cached", "synthetic-before")
    const lateWrite = Promise.resolve().then(() => {
      storage.setItem("cached", "synthetic-after")
      storage.setItem("new-key", "synthetic-late")
    })

    storage.dispose()
    await expect(lateWrite).resolves.toBeUndefined()

    expect(storage.getItem("cached")).toBeNull()
    expect(storage.getItem("new-key")).toBeNull()
  })

  it("cannot contaminate attempt B when disposed attempt A completes later", async () => {
    const attemptA = new DisposableMemoryStorage()
    attemptA.setItem("session", "synthetic-A")
    const lateCompletion = Promise.resolve().then(() => {
      attemptA.setItem("session", "synthetic-late-A")
      attemptA.clear()
      attemptA.setItem("metadata", "synthetic-late-metadata")
    })

    attemptA.dispose()
    const attemptB = new DisposableMemoryStorage()
    expect(attemptB.getItem("session")).toBeNull()
    attemptB.setItem("session", "synthetic-B")
    await lateCompletion

    expect(attemptA.getItem("session")).toBeNull()
    expect(attemptA.getItem("metadata")).toBeNull()
    expect(attemptB.getItem("session")).toBe("synthetic-B")
    expect(attemptB.getItem("metadata")).toBeNull()
  })

  it("has no enumerable backing values or export/enumeration API", () => {
    const storage = new DisposableMemoryStorage()
    storage.setItem("synthetic-key", "synthetic-value")

    expect(Object.keys(storage)).toEqual([])
    expect(JSON.stringify(storage)).toBe("{}")
    expect(Object.getOwnPropertyNames(DisposableMemoryStorage.prototype).sort()).toEqual(
      ["constructor", "setItem", "getItem", "removeItem", "clear", "dispose"].sort(),
    )
  })

  it("does not access browser persistence at import time or during storage operations", async () => {
    const denyPersistence = () => {
      throw new Error("Browser persistence must not be accessed")
    }
    const local = vi.spyOn(window, "localStorage", "get").mockImplementation(denyPersistence)
    const session = vi.spyOn(window, "sessionStorage", "get").mockImplementation(denyPersistence)
    const cookieRead = vi.spyOn(document, "cookie", "get").mockImplementation(denyPersistence)
    const cookieWrite = vi.spyOn(document, "cookie", "set").mockImplementation(denyPersistence)
    const indexedDB = vi.fn(denyPersistence)
    const caches = vi.fn(denyPersistence)
    const originalIndexedDB = Object.getOwnPropertyDescriptor(window, "indexedDB")
    const originalCaches = Object.getOwnPropertyDescriptor(window, "caches")
    Object.defineProperty(window, "indexedDB", { configurable: true, get: indexedDB })
    Object.defineProperty(window, "caches", { configurable: true, get: caches })

    try {
      vi.resetModules()
      const { DisposableMemoryStorage: Storage } = await import("@/lib/auth/memory-storage")
      const storage = new Storage()
      storage.setItem("synthetic-key", "synthetic-value")
      expect(storage.getItem("synthetic-key")).toBe("synthetic-value")
      storage.removeItem("synthetic-key")
      storage.clear()
      storage.dispose()
      storage.setItem("late", "synthetic-late")
      expect(storage.getItem("late")).toBeNull()

      for (const spy of [local, session, cookieRead, cookieWrite, indexedDB, caches]) {
        expect(spy).not.toHaveBeenCalled()
      }
    } finally {
      for (const [key, descriptor] of [
        ["indexedDB", originalIndexedDB],
        ["caches", originalCaches],
      ] as const) {
        if (descriptor === undefined) {
          Reflect.deleteProperty(window, key)
        } else {
          Object.defineProperty(window, key, descriptor)
        }
      }
    }
  })
})
