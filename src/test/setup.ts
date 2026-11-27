import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach, beforeEach, expect, vi } from "vitest"

// A forgotten mock must never fall through to a real API or Cognito request.
const unexpectedFetch = vi.fn(() => Promise.reject(new Error("Unmocked network request blocked")))

beforeEach(() => {
  unexpectedFetch.mockClear()
  vi.stubGlobal("fetch", unexpectedFetch)
})

afterEach(() => {
  cleanup()
  expect(unexpectedFetch, "All test networking must be explicitly mocked").not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

if (typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })
}
