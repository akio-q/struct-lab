import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

const guard = pathToFileURL(resolve("tests/e2e/server-network-guard.mjs")).href
// Loaded BEFORE the real guard. A regression can only reach these fakes, never a live host.
const mocks = `data:text/javascript,${encodeURIComponent(`
  import http from 'node:http';
  import https from 'node:https';
  import { syncBuiltinESMExports } from 'node:module';
  globalThis.__transportCalls = [];
  globalThis.fetch = async (input, options) => {
    globalThis.__transportCalls.push({ kind: 'fetch', redirect: options?.redirect });
    return new Response('synthetic');
  };
  for (const transport of [http, https]) for (const method of ['get', 'request'])
    transport[method] = () => { globalThis.__transportCalls.push({ kind: method }); return 'mock'; };
  syncBuiltinESMExports();
`)}`

function probe(source: string) {
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", source], {
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, NODE_OPTIONS: `--import=${mocks} --import=${guard}` },
      stdio: ["ignore", "pipe", "pipe"],
    }),
  ) as unknown
}

describe("authentication E2E server network guard", () => {
  it("blocks string, URL, Request and options inputs before the mocked transport", () => {
    expect(
      probe(`
      import http from 'node:http';
      import https, { request as capturedRequest } from 'node:https';
      const url = 'https://synthetic.cognito-idp.eu-north-1.amazonaws.com/';
      const targets = [
        () => fetch(url), () => fetch(new URL(url)), () => fetch(new Request(url)),
        () => https.get(url), () => https.request(new URL(url)),
        () => http.get({ host: 'synthetic.execute-api.eu-north-1.amazonaws.com:80' }),
        () => capturedRequest({ hostname: 'synthetic.amazoncognito.com' }),
        () => https.request({ hostname: 'SYNTHETIC.AMAZONAWS.COM.' }),
        () => https.request({ hostname: 'synthetic.amazonaws.com.cn' }),
      ];
      let blocked = 0;
      for (const target of targets) try { await target(); } catch (error) {
        if (error.message === 'AWS traffic is forbidden in the authentication test server') blocked++;
        else throw error;
      }
      console.log(JSON.stringify({ blocked, sent: globalThis.__transportCalls.length }));
    `),
    ).toEqual({ blocked: 9, sent: 0 })
  })

  it("blocks explicit hostname overrides in request(url, options) signatures", () => {
    expect(
      probe(`
      import http from 'node:http';
      import https from 'node:https';
      const targets = [
        () => https.request('https://localhost/', { hostname: 'synthetic.amazonaws.com' }, () => {}),
        () => http.get(new URL('http://localhost/'), { host: 'synthetic.amazonaws.com:80' }),
        () => https.get({ hostname: 'localhost', host: 'synthetic.amazonaws.com' }),
      ];
      let blocked = 0;
      for (const target of targets) try { await target(); } catch (error) {
        if (error.message === 'AWS traffic is forbidden in the authentication test server') blocked++;
        else throw error;
      }
      console.log(JSON.stringify({ blocked, sent: globalThis.__transportCalls.length }));
    `),
    ).toEqual({ blocked: 3, sent: 0 })
  })

  it("forces redirect rejection, including a Request or init requesting follow", () => {
    expect(
      probe(`
      await fetch('http://localhost/redirect');
      await fetch(new Request('http://localhost/redirect', { redirect: 'follow' }));
      await fetch('http://localhost/redirect', { redirect: 'follow' });
      console.log(JSON.stringify(globalThis.__transportCalls));
    `),
    ).toEqual(Array.from({ length: 3 }, () => ({ kind: "fetch", redirect: "error" })))
  })

  it("rejects real local redirects before contacting even a local redirect target", () => {
    const result = execFileSync(
      process.execPath,
      [
        "--import",
        guard,
        "--input-type=module",
        "-e",
        `
      import http from 'node:http';
      let targetRequests = 0;
      const server = http.createServer((request, response) => {
        if (request.url === '/redirect') { response.writeHead(302, { location: '/target' }); response.end(); }
        else { targetRequests++; response.end('synthetic'); }
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      let rejected = false;
      try { await fetch('http://127.0.0.1:' + server.address().port + '/redirect'); }
      catch { rejected = true; }
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      console.log(JSON.stringify({ rejected, targetRequests }));
    `,
      ],
      { encoding: "utf8", timeout: 15_000, env: { ...process.env, NODE_OPTIONS: "" } },
    )
    expect(JSON.parse(result)).toEqual({ rejected: true, targetRequests: 0 })
  })

  it("inherits the preloads through a Next-style fork and protects captured ESM references", () => {
    expect(
      probe(`
      import { fork } from 'node:child_process';
      import { createRequire } from 'node:module';
      const require = createRequire(import.meta.url);
      const { getParsedNodeOptions, formatNodeOptions } = require('next/dist/server/lib/utils');
      // The probe is launched with -e; real next-dev is a file, without eval CLI flags.
      process.execArgv.length = 0;
      const formatted = formatNodeOptions(getParsedNodeOptions());
      const child = fork('-e', [\`
        import { request } from 'node:https';
        let blocked = false;
        try { request('https://localhost/', { hostname: 'synthetic.amazonaws.com' }); }
        catch (error) { blocked = error.message.includes('AWS traffic is forbidden'); }
        process.send({ blocked, sent: globalThis.__transportCalls.length });
      \`], { execArgv: ['--input-type=module'], env: { ...process.env, NODE_OPTIONS: formatted.nodeOptions }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      const result = await new Promise((resolve, reject) => {
        child.on('message', resolve); child.on('error', reject);
        child.on('exit', code => { if (code) reject(new Error('Child exited ' + code)); });
      });
      console.log(JSON.stringify(result));
    `),
    ).toEqual({ blocked: true, sent: 0 })
  })
})
