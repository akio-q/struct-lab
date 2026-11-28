import type { Route } from "@playwright/test"
import { describe, expect, it } from "vitest"
import { createNetworkGuardHandler } from "../../tests/e2e/network-guard"
import {
  classifyBrowserRequest,
  PROTECTED_ADMIN_PATHNAME,
  type BrowserRequestDescriptor,
  type RequestClassification,
} from "../../tests/e2e/request-classifier"

const ORIGIN = "http://localhost:3000"
const ADMIN_URL = `${ORIGIN}${PROTECTED_ADMIN_PATHNAME}`
const CACHE_BUSTER = "abcdefghijklmnop"
const STATE_TREE = encodeURIComponent(
  JSON.stringify([
    "",
    {
      children: ["admin", { children: ["students", { children: ["__PAGE__", {}] }] }],
    },
    null,
    null,
    true,
  ]),
)

const DOCUMENT_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
} as const

function classify(overrides: Partial<BrowserRequestDescriptor> = {}): RequestClassification {
  return classifyBrowserRequest(
    {
      url: `${ADMIN_URL}?_rsc=${CACHE_BUSTER}`,
      method: "GET",
      hasPostData: false,
      isNavigationRequest: false,
      resourceType: "fetch",
      headers: { rsc: "1", "next-router-state-tree": STATE_TREE },
      frameUrl: `${ORIGIN}/`,
      ...overrides,
    },
    { applicationOrigin: ORIGIN },
  )
}

function documentRequest(
  overrides: Partial<BrowserRequestDescriptor> = {},
): Partial<BrowserRequestDescriptor> {
  return {
    url: ADMIN_URL,
    isNavigationRequest: true,
    resourceType: "document",
    headers: { ...DOCUMENT_HEADERS },
    ...overrides,
  }
}

function application(envelope: "page" | "document" | "rsc"): RequestClassification {
  return { kind: "application", envelope }
}

function protectedApi(): RequestClassification {
  return { kind: "api", endpoint: "protected" }
}

function publicApi(): RequestClassification {
  return { kind: "api", endpoint: "public" }
}

describe("request classifier: application document navigation", () => {
  it("accepts a coherent document navigation to the exact protected route", () => {
    expect(classify(documentRequest())).toEqual(application("document"))
  })

  it("accepts an initial navigation when frame metadata is unavailable", () => {
    expect(classify(documentRequest({ frameUrl: null }))).toEqual(application("document"))
  })

  it("accepts an initial about:blank frame", () => {
    expect(classify(documentRequest({ frameUrl: "about:blank" }))).toEqual(application("document"))
  })

  it.each([
    ["a non-GET method", { method: "POST" }],
    ["a request body", { hasPostData: true }],
    ["a non-navigation request", { isNavigationRequest: false }],
    ["a non-document resource", { resourceType: "fetch" }],
    ["an Authorization header", { headers: { ...DOCUMENT_HEADERS, authorization: "Bearer x" } }],
    ["an RSC marker", { headers: { ...DOCUMENT_HEADERS, rsc: "1" } }],
    [
      "a router-state tree",
      { headers: { ...DOCUMENT_HEADERS, "next-router-state-tree": STATE_TREE } },
    ],
    ["a prefetch marker", { headers: { ...DOCUMENT_HEADERS, "next-router-prefetch": "1" } }],
    ["a query string", { url: `${ADMIN_URL}?limit=20` }],
    ["a JSON Accept header", { headers: { ...DOCUMENT_HEADERS, accept: "application/json" } }],
    ["an RSC Accept header", { headers: { ...DOCUMENT_HEADERS, accept: "text/x-component" } }],
    ["a missing Accept header", { headers: { "sec-fetch-dest": "document" } }],
    [
      "a contradictory fetch destination",
      { headers: { ...DOCUMENT_HEADERS, "sec-fetch-dest": "empty" } },
    ],
    ["a contradictory fetch mode", { headers: { ...DOCUMENT_HEADERS, "sec-fetch-mode": "cors" } }],
    ["a frame from another origin", { frameUrl: "http://127.0.0.1:3001/" }],
  ])("rejects %s", (_label, overrides) => {
    expect(classify(documentRequest(overrides))).toEqual(protectedApi())
  })
})

describe("request classifier: application RSC envelopes", () => {
  it("accepts router-state navigation", () => {
    expect(classify()).toEqual(application("rsc"))
  })

  it("accepts full prefetch", () => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "next-router-prefetch": "1",
          accept: "text/x-component",
        },
      }),
    ).toEqual(application("rsc"))
  })

  it("accepts tree/segment prefetch without a router-state tree", () => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-prefetch": "1",
          "next-router-segment-prefetch": "/_tree",
        },
      }),
    ).toEqual(application("rsc"))
  })

  it.each(["2", "3"])("accepts partial-prefetch mode %s", (prefetch) => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "next-router-prefetch": prefetch,
        },
      }),
    ).toEqual(application("rsc"))
  })

  it("accepts a development HMR refresh envelope", () => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "next-hmr-refresh": "1",
        },
      }),
    ).toEqual(application("rsc"))
  })

  it("treats a legacy prefetch 0 header as an absent prefetch", () => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "next-router-prefetch": "0",
        },
      }),
    ).toEqual(application("rsc"))
  })

  it("accepts framework next-url metadata with a matching cache buster", () => {
    expect(
      classify({
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "next-url": "/admin/students",
        },
      }),
    ).toEqual(application("rsc"))
  })

  it.each([
    ["a non-GET method", { method: "POST" }],
    ["a request body", { hasPostData: true }],
    ["a navigation request", { isNavigationRequest: true }],
    ["a document resource", { resourceType: "document" }],
    ["a missing frame", { frameUrl: null }],
    ["an about:blank frame", { frameUrl: "about:blank" }],
    ["an external frame", { frameUrl: "http://127.0.0.1:3001/" }],
    [
      "an Authorization header",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, authorization: "Bearer x" } },
    ],
    [
      "a Content-Type header",
      {
        headers: {
          rsc: "1",
          "next-router-state-tree": STATE_TREE,
          "content-type": "application/json",
        },
      },
    ],
    [
      "a JSON Accept header",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, accept: "application/json" } },
    ],
    [
      "a server action marker",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, "next-action": "abc" } },
    ],
    [
      "a contradictory fetch destination",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, "sec-fetch-dest": "document" } },
    ],
    ["only the rsc header", { headers: { rsc: "1" } }],
    ["only an _rsc query parameter", { url: `${ADMIN_URL}?_rsc=${CACHE_BUSTER}`, headers: {} }],
    [
      "an rsc header with an unknown prefetch mode",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, "next-router-prefetch": "9" } },
    ],
    [
      "a malformed router-state tree",
      { headers: { rsc: "1", "next-router-state-tree": "not-json" } },
    ],
    [
      "a non-array router-state tree",
      { headers: { rsc: "1", "next-router-state-tree": encodeURIComponent('{"a":1}') } },
    ],
    [
      "a segment prefetch without prefetch 1",
      { headers: { rsc: "1", "next-router-segment-prefetch": "/_tree" } },
    ],
    [
      "a malformed segment path",
      {
        headers: { rsc: "1", "next-router-prefetch": "1", "next-router-segment-prefetch": "tree" },
      },
    ],
    ["a missing cache buster", { url: ADMIN_URL }],
    ["a malformed cache buster", { url: `${ADMIN_URL}?_rsc=short` }],
    ["a duplicate cache buster", { url: `${ADMIN_URL}?_rsc=${CACHE_BUSTER}&_rsc=${CACHE_BUSTER}` }],
    ["an unexpected query parameter", { url: `${ADMIN_URL}?limit=20&_rsc=${CACHE_BUSTER}` }],
    ["a cursor parameter", { url: `${ADMIN_URL}?cursor=opaque&_rsc=${CACHE_BUSTER}` }],
    [
      "a cache buster without framework headers",
      { url: `${ADMIN_URL}?_rsc=${CACHE_BUSTER}`, headers: { rsc: "1" } },
    ],
    [
      "a malformed HMR marker",
      { headers: { rsc: "1", "next-router-state-tree": STATE_TREE, "next-hmr-refresh": "true" } },
    ],
    ["an HMR marker without a state tree", { headers: { rsc: "1", "next-hmr-refresh": "1" } }],
  ])("rejects %s", (_label, overrides) => {
    expect(classify(overrides)).toEqual(protectedApi())
  })
})

describe("request classifier: non-application traffic", () => {
  it("requires a mock for a protected API fetch with Authorization", () => {
    expect(
      classify({
        headers: { authorization: "Bearer synthetic", accept: "application/json" },
      }),
    ).toEqual(protectedApi())
  })

  it("requires a mock for a protected API fetch without Authorization", () => {
    expect(classify({ headers: { accept: "application/json" } })).toEqual(protectedApi())
  })

  it("requires a mock for a bare ambiguous fetch", () => {
    expect(classify({ headers: {} })).toEqual(protectedApi())
  })

  it("requires a mock for a document-shaped public API request", () => {
    expect(classify(documentRequest({ url: `${ORIGIN}/students` }))).toEqual(publicApi())
  })

  it.each(["/students", "/students/", "/health", "/health/live"])(
    "requires a mock for public API path %s",
    (pathname) => {
      expect(classify({ url: `${ORIGIN}${pathname}`, headers: {} })).toEqual(publicApi())
    },
  )

  it.each([
    "/admin",
    "/admin/",
    "/admin/other",
    "/admin/students/",
    "/admin/students/extra",
    "/admin%2Fstudents",
    "/admin/students%2F",
    "/%61dmin/students",
    "/ADMIN/STUDENTS",
    "/Admin/Students",
  ])("rejects unknown or ambiguous admin path %s", (pathname) => {
    expect(classify({ url: `${ORIGIN}${pathname}`, headers: {} })).toEqual({
      kind: "unexpected",
      reason: pathname.includes("%") ? "ambiguous-path" : "unknown-admin-path",
    })
  })

  it("rejects an encoded exact path even when it decodes to the protected route", () => {
    expect(classify({ url: `${ORIGIN}/%61dmin/students`, headers: {} })).toEqual({
      kind: "unexpected",
      reason: "ambiguous-path",
    })
  })

  it.each([
    "https://example.invalid/admin/students",
    "http://127.0.0.1:3001/admin/students",
    "https://cognito-idp.eu-north-1.amazonaws.com/",
  ])("rejects external origin %s regardless of navigation metadata", (url) => {
    expect(
      classify({ ...documentRequest({ url }), headers: { ...DOCUMENT_HEADERS, rsc: "1" } }),
    ).toEqual({
      kind: "unexpected",
      reason: "external-origin",
    })
  })

  it("rejects an invalid URL", () => {
    expect(classify({ url: "not a url" })).toEqual({
      kind: "unexpected",
      reason: "ambiguous-path",
    })
  })

  it.each(["/", "/register", "/login", "/_next/static/chunk.js"])(
    "keeps the existing fallback for %s",
    (pathname) => {
      expect(classify({ url: `${ORIGIN}${pathname}`, headers: {} })).toEqual(application("page"))
    },
  )
})

describe("network guard handler", () => {
  function fakeRoute(
    descriptor: BrowserRequestDescriptor,
    options: { frameThrows?: boolean } = {},
  ): { route: Route; calls: string[] } {
    const calls: string[] = []
    const route = {
      request: () => ({
        url: () => descriptor.url,
        method: () => descriptor.method,
        postData: () => (descriptor.hasPostData ? "{}" : null),
        isNavigationRequest: () => descriptor.isNavigationRequest,
        resourceType: () => descriptor.resourceType,
        headers: () => descriptor.headers,
        frame: () => {
          if (options.frameThrows) throw new Error("Frame unavailable")
          return { url: () => descriptor.frameUrl ?? "" }
        },
      }),
      fallback: async () => {
        calls.push("fallback")
      },
      abort: async (code?: string) => {
        calls.push(`abort:${code}`)
      },
    } as unknown as Route
    return { route, calls }
  }

  function handler() {
    const unexpected: string[] = []
    return {
      unexpected,
      handle: createNetworkGuardHandler({ applicationOrigin: ORIGIN, unexpected }),
    }
  }

  it("falls through for application document navigation", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: ADMIN_URL,
      method: "GET",
      hasPostData: false,
      isNavigationRequest: true,
      resourceType: "document",
      headers: { ...DOCUMENT_HEADERS },
      frameUrl: null,
    })
    await handle(route)
    expect(calls).toEqual(["fallback"])
    expect(unexpected).toEqual([])
  })

  it("falls through for a coherent RSC request", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: `${ADMIN_URL}?_rsc=${CACHE_BUSTER}`,
      method: "GET",
      hasPostData: false,
      isNavigationRequest: false,
      resourceType: "fetch",
      headers: { rsc: "1", "next-router-state-tree": STATE_TREE },
      frameUrl: `${ORIGIN}/`,
    })
    await handle(route)
    expect(calls).toEqual(["fallback"])
    expect(unexpected).toEqual([])
  })

  it("aborts and sanitizes an unmocked protected API request", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: `${ADMIN_URL}?limit=20&cursor=opaque-secret`,
      method: "GET",
      hasPostData: false,
      isNavigationRequest: false,
      resourceType: "fetch",
      headers: {
        authorization: "Bearer synthetic-secret",
        accept: "application/json",
        "x-private": "do-not-record",
      },
      frameUrl: `${ORIGIN}/`,
    })
    await handle(route)
    expect(calls).toEqual(["abort:blockedbyclient"])
    expect(unexpected).toEqual(["GET http://localhost:3000/admin/students [api:protected]"])
  })

  it("aborts a public API request without a mock", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: `${ORIGIN}/students`,
      method: "POST",
      hasPostData: true,
      isNavigationRequest: false,
      resourceType: "fetch",
      headers: { "content-type": "application/json" },
      frameUrl: `${ORIGIN}/register`,
    })
    await handle(route)
    expect(calls).toEqual(["abort:blockedbyclient"])
    expect(unexpected).toEqual(["POST http://localhost:3000/students [api:public]"])
  })

  it("aborts an unknown admin path without leaking its query", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: `${ORIGIN}/admin/other?secret=value`,
      method: "GET",
      hasPostData: false,
      isNavigationRequest: true,
      resourceType: "document",
      headers: { ...DOCUMENT_HEADERS },
      frameUrl: null,
    })
    await handle(route)
    expect(calls).toEqual(["abort:blockedbyclient"])
    expect(unexpected).toEqual([
      "GET http://localhost:3000/admin/other [unexpected:unknown-admin-path]",
    ])
  })

  it("aborts external traffic even with navigation-looking headers", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: "https://example.invalid/admin/students",
      method: "GET",
      hasPostData: false,
      isNavigationRequest: true,
      resourceType: "document",
      headers: { ...DOCUMENT_HEADERS, rsc: "1" },
      frameUrl: null,
    })
    await handle(route)
    expect(calls).toEqual(["abort:blockedbyclient"])
    expect(unexpected).toEqual([
      "GET https://example.invalid/admin/students [unexpected:external-origin]",
    ])
  })

  it("handles unavailable frame metadata without throwing", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute(
      {
        url: ADMIN_URL,
        method: "GET",
        hasPostData: false,
        isNavigationRequest: true,
        resourceType: "document",
        headers: { ...DOCUMENT_HEADERS },
      },
      { frameThrows: true },
    )
    await handle(route)
    expect(calls).toEqual(["fallback"])
    expect(unexpected).toEqual([])
  })

  it("records an invalid URL without echoing it", async () => {
    const { handle, unexpected } = handler()
    const { route, calls } = fakeRoute({
      url: "not a url",
      method: "GET",
      hasPostData: false,
      isNavigationRequest: false,
      resourceType: "fetch",
      headers: {},
      frameUrl: null,
    })
    await handle(route)
    expect(calls).toEqual(["abort:blockedbyclient"])
    expect(unexpected).toEqual(["GET [invalid-url] [unexpected:ambiguous-path]"])
  })
})
