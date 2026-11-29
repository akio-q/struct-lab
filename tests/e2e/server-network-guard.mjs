import http from "node:http"
import https from "node:https"
import { syncBuiltinESMExports } from "node:module"

// Test-server preload only. Browser mocks cannot intercept a mistaken SSR AWS request.
function denyAws(input) {
  if (typeof input === "string" || input instanceof URL) {
    denyHostname(new URL(input).hostname)
  } else if (input && typeof input === "object") {
    // Node accepts request(url, options, callback): options can override the URL's host.
    // Check both host spellings conservatively, not just the first defined property.
    denyHostname(input.hostname)
    denyHostname(input.host)
    if (input.url) denyAws(input.url) // Fetch Request inputs.
  }
}

function denyHostname(value) {
  const hostname = String(value ?? "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "")
  if (/(^|\.)(amazonaws\.com(?:\.cn)?|amazoncognito\.com)$/i.test(hostname)) {
    throw new Error("AWS traffic is forbidden in the authentication test server")
  }
}

const fetch = globalThis.fetch
globalThis.fetch = async function (input, options) {
  denyAws(input)
  denyAws(options)
  // Native fetch follows redirects internally without re-entering this wrapper.
  // Test SSR needs no redirects; fail before a redirect can reach an AWS host.
  return fetch.call(this, input, { ...options, redirect: "error" })
}
for (const transport of [http, https]) {
  for (const method of ["request", "get"]) {
    const original = transport[method]
    transport[method] = function (input, ...args) {
      denyAws(input)
      if (args[0] && typeof args[0] === "object") denyAws(args[0])
      return original.call(this, input, ...args)
    }
  }
}
syncBuiltinESMExports()
