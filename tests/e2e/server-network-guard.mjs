import http from "node:http"
import https from "node:https"
import { syncBuiltinESMExports } from "node:module"

// Test-server preload only. Browser mocks cannot intercept a mistaken SSR AWS request.
function denyAws(input) {
  let hostname
  if (typeof input === "string" || input instanceof URL) hostname = new URL(input).hostname
  else hostname = input?.hostname ?? input?.host ?? (input?.url ? new URL(input.url).hostname : "")
  hostname = String(hostname ?? "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "")
  if (/(^|\.)(amazonaws\.com(?:\.cn)?|amazoncognito\.com)$/i.test(hostname)) {
    throw new Error("AWS traffic is forbidden in the authentication test server")
  }
}

const fetch = globalThis.fetch
globalThis.fetch = async function (input, options) {
  denyAws(input)
  return fetch.call(this, input, options)
}
for (const transport of [http, https]) {
  for (const method of ["request", "get"]) {
    const original = transport[method]
    transport[method] = function (input, ...args) {
      denyAws(input)
      return original.call(this, input, ...args)
    }
  }
}
syncBuiltinESMExports()
