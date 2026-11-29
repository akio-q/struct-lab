import type { BrowserContext, Route } from "@playwright/test"
import { classifyBrowserRequest, describePlaywrightRequest } from "./request-classifier"

/** Only the part of BrowserContext the guard needs, so tests can use a fake. */
export type RouteRegistrar = Pick<BrowserContext, "route">

export interface NetworkGuardOptions {
  readonly applicationOrigin: string
  /** Sanitized `METHOD origin/pathname [classification]` entries. */
  readonly unexpected: string[]
}

function describeUnexpected(route: Route, classification: string): string {
  const method = route.request().method()
  try {
    const url = new URL(route.request().url())
    return `${method} ${url.origin}${url.pathname} [${classification}]`
  } catch {
    return `${method} [invalid-url] [${classification}]`
  }
}

/**
 * Context-level default-deny handler.
 *
 * Application traffic falls through to page-level mocks and then the app
 * server. Everything else is aborted and recorded. No query values, headers,
 * tokens or student data are retained.
 */
export function createNetworkGuardHandler(options: NetworkGuardOptions) {
  return async function handle(route: Route): Promise<void> {
    const classification = classifyBrowserRequest(describePlaywrightRequest(route.request()), {
      applicationOrigin: options.applicationOrigin,
    })

    if (classification.kind === "application") {
      await route.fallback()
      return
    }

    const label =
      classification.kind === "api"
        ? `api:${classification.endpoint}`
        : `unexpected:${classification.reason}`
    options.unexpected.push(describeUnexpected(route, label))
    await route.abort("blockedbyclient")
  }
}

/**
 * Installs the guard on a context. The caller decides what to do with
 * `unexpected`; the shared fixture asserts it stays empty.
 */
export async function installNetworkGuard(
  context: RouteRegistrar,
  applicationOrigin: string,
): Promise<{ unexpected: string[] }> {
  const unexpected: string[] = []
  await context.route(/^https?:\/\//, createNetworkGuardHandler({ applicationOrigin, unexpected }))
  return { unexpected }
}
