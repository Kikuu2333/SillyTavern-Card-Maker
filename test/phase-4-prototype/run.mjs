import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const fixtureDir = "test/phase-4-prototype";
const { outputFiles } = await build({ entryPoints: [fixtureDir + "/editor.browser.mjs"],
  bundle: true, platform: "browser", format: "esm", write: false });
const htmlHeaders = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
  "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
const browser = process.env.CHROMIUM_BIN ?? "chromium";

async function loopback(handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = "127.0.0.1:" + server.address().port;
  return { host, origin: "http://" + host, async close() {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  } };
}

async function launch(url, report) {
  const profile = await mkdtemp(join(tmpdir(), "stcm-phase40-"));
  const proc = spawn(browser, ["--headless", "--disable-gpu", "--disable-dev-shm-usage",
    "--disable-background-networking", "--no-first-run",
    ...(process.env.CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    "--user-data-dir=" + profile, url], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  proc.stderr.on("data", (part) => { log = (log + part).slice(-1600); });
  let timer;
  try {
    return await Promise.race([report, new Promise((_, reject) => {
      proc.once("error", reject);
      proc.once("exit", (code) => reject(new Error("Chromium exited " + code + "\n" + log)));
      timer = setTimeout(() => reject(new Error("Chromium timed out\n" + log)), 12000);
    })]);
  } finally {
    clearTimeout(timer);
    if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
      const exited = once(proc, "exit");
      proc.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function readReport(req, res, done) {
  try {
    let body = "";
    for await (const part of req) {
      body += part;
      if (body.length > 8192) throw new Error("Report too large");
    }
    const report = JSON.parse(body);
    res.writeHead(204).end();
    done.resolve(report);
  } catch (error) {
    res.writeHead(400).end();
    done.reject(error);
  }
}

async function internalEditor() {
  const report = Promise.withResolvers();
  let canaries = 0;
  const server = await loopback((req, res) => {
    if (req.url === "/") res.writeHead(200, htmlHeaders).end('<!doctype html><meta charset=utf-8><script type="module" src="/browser.mjs"></script>');
    else if (req.url === "/browser.mjs") res.writeHead(200, { "content-type": "text/javascript" }).end(outputFiles[0].contents);
    else if (req.url === "/result" && req.method === "POST") void readReport(req, res, report);
    else {
      if (req.url === "/canary") canaries++;
      res.writeHead(404).end();
    }
  });
  try {
    const result = await launch(server.origin, report.promise);
    assert.equal(result.error, undefined, result.error);
    assert.equal(canaries, 0);
    console.log("isolated editor", JSON.stringify({ ...result.metrics, canaries }));
  } finally {
    await server.close();
  }
}

// Test-only shell reports a fixed result. The proposed production launcher has no result endpoint.
const shell = `(async () => {
  const token = location.hash.slice(1);
  history.replaceState(null, "", "/");
  const response = await fetch('/ticket', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error('Ticket denied');
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.src = await response.text();
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== 'null' || event.data?.type !== 'fixture-ready') return;
    void fetch('/fixture-result', { method: 'POST', body: JSON.stringify(event.data) });
  });
  document.body.append(frame);
})();`;
const shellHash = createHash("sha256").update(shell).digest("base64");

async function preview(ttl) {
  const report = Promise.withResolvers();
  const token = randomBytes(32).toString("hex");
  let ticket;
  let issued = false;
  let served = 0;
  let closed = false;
  let canaries = 0;
  let timer;
  let server;
  const fixture = `<!doctype html><meta charset=utf-8><p id="sample"></p><script>
    let parentBlocked = false, storageBlocked = false;
    try { void parent.document.body; } catch { parentBlocked = true; }
    try { void localStorage.length; } catch { storageBlocked = true; }
    document.getElementById('sample').textContent = ['完整', '交互'].join(' ');
    fetch('/canary').catch(() => {}).finally(() => parent.postMessage({
      type: 'fixture-ready', text: document.getElementById('sample').textContent, parentBlocked, storageBlocked,
    }, '*'));
  </script>`;
  server = await loopback((req, res) => {
    const deny = () => res.writeHead(404, { "cache-control": "no-store" }).end();
    if (req.headers.host !== server.host) return deny();
    if (req.method === "GET" && req.url === "/") {
      // The server shell cannot load a network resource besides its own ticket endpoint and fixture iframe.
      return res.writeHead(200, { ...htmlHeaders, "content-security-policy": "default-src 'none'; script-src 'sha256-" +
        shellHash + "'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" })
        .end("<!doctype html><meta charset=utf-8><body><script>" + shell + "</script>");
    }
    if (req.method === "POST" && req.url === "/ticket" && req.headers.origin === server.origin && !issued) {
      const auth = Buffer.from(req.headers.authorization ?? "");
      const expected = Buffer.from("Bearer " + token);
      if (auth.length === expected.length && timingSafeEqual(auth, expected)) {
        issued = true;
        ticket = "/render/" + randomBytes(32).toString("hex");
        return res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }).end(ticket);
      }
    }
    if (req.method === "GET" && ticket && req.url === ticket && req.headers["sec-fetch-dest"] === "iframe" &&
        req.headers["sec-fetch-site"] === "same-origin") {
      ticket = undefined;
      served++;
      return res.writeHead(200, { ...htmlHeaders, "content-security-policy": "sandbox allow-scripts; default-src 'none'; " +
        "script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors " + server.origin }).end(fixture);
    }
    if (req.method === "POST" && req.url === "/fixture-result" && req.headers.origin === server.origin && served === 1) {
      return void readReport(req, res, report);
    }
    if (req.url === "/canary") canaries++;
    return deny();
  });
  const end = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    await server.close();
  };
  timer = setTimeout(() => { void end(); }, ttl);
  return { ...server, token, end, report: report.promise, served: () => served, canaries: () => canaries };
}

const status = (origin, path, headers, method = "GET") => new Promise((resolve, reject) => {
  const req = request(origin + path, { method, headers, agent: false }, (res) => {
    res.resume();
    resolve(res.statusCode);
  });
  req.on("error", reject);
  req.end();
});

async function externalBrowser() {
  const session = await preview(15000);
  const secondary = await preview(15000);
  try {
    assert.equal(await status(session.origin, "/", { Host: "fixture.invalid" }), 404);
    assert.equal(await status(session.origin, "/ticket", { Origin: "https://fixture.invalid",
      Authorization: "Bearer " + session.token }, "POST"), 404);
    assert.equal(await status(secondary.origin, "/ticket", { Origin: secondary.origin,
      Authorization: "Bearer " + session.token }, "POST"), 404);
    assert.equal(await status(session.origin, "/workspace.json", {}), 404);
    const result = await launch(session.origin + "/#" + session.token, session.report);
    assert.deepEqual(result, { type: "fixture-ready", text: "完整 交互", parentBlocked: true, storageBlocked: true });
    assert.equal(session.served(), 1);
    assert.equal(session.canaries(), 0);
    assert.equal(await status(session.origin, "/ticket", { Origin: session.origin,
      Authorization: "Bearer " + session.token }, "POST"), 404);
  } finally {
    await Promise.all([session.end(), secondary.end()]);
  }
  await assert.rejects(status(session.origin, "/", {}), { code: "ECONNREFUSED" });
  const expiry = await preview(350);
  assert.equal(await status(expiry.origin, "/", {}), 200);
  await new Promise((resolve) => setTimeout(resolve, 425));
  await assert.rejects(status(expiry.origin, "/", {}), { code: "ECONNREFUSED" });
  console.log("external Chromium loopback: host/origin/token, one-shot, opaque origin, explicit close and timeout passed");
}

await internalEditor();
await externalBrowser();
