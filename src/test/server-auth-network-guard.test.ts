import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

describe("authentication E2E server network guard", () => {
  it("blocks server fetch and HTTP(S) AWS transports before any request is sent", () => {
    const preload = pathToFileURL(resolve("tests/e2e/server-network-guard.mjs")).href
    const result = execFileSync(
      process.execPath,
      [
        "--import",
        preload,
        "--input-type=module",
        "-e",
        `
      import http from 'node:http';
      import https from 'node:https';
      const targets = [
        () => fetch('https://cognito-idp.eu-north-1.amazonaws.com/'),
        () => fetch('https://synthetic.execute-api.eu-north-1.amazonaws.com/students'),
        () => https.get('https://cognito-idp.eu-north-1.amazonaws.com/'),
        () => https.request({ hostname: 'cognito-idp.eu-north-1.amazonaws.com', path: '/' }),
        () => http.get({ host: 'synthetic.execute-api.eu-north-1.amazonaws.com:80', path: '/' }),
      ];
      let blocked = 0;
      for (const target of targets) {
        try { await target(); } catch (error) {
          if (error.message === 'AWS traffic is forbidden in the authentication test server') blocked++;
          else throw error;
        }
      }
      console.log(JSON.stringify({ blocked }));
    `,
      ],
      { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] },
    )
    expect(JSON.parse(result)).toEqual({ blocked: 5 })
  })
})
