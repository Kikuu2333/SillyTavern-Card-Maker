import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { createServer as createViteServer } from "vite";

const workerSuite = process.argv[2] === "regex";
const workbenchSuite = process.argv[2] === "workbench";
const protocolSuite = process.argv[2] === "protocol";
const phase24Suite = process.argv[2] === "phase-24";
const localModel = phase24Suite ? process.env.STCM_TEST_LOCAL_MODEL : undefined;
const artSuite = process.argv[2] === "phase-41";
const artPerformance = process.argv[2] === "phase-41-performance";
const appSuite = workbenchSuite || protocolSuite || phase24Suite || artSuite || artPerformance;
const useVite = workerSuite || appSuite;
const temp = mkdtempSync(join(tmpdir(), "stcm-browser-"));
const vite = useVite ? await createViteServer({
  cacheDir: join(temp, "vite"), configFile: appSuite ? undefined : false, appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  ...(appSuite ? { optimizeDeps: {
    noDiscovery: true, include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "markdown-it", "dompurify"],
  } } : {}),
}) : undefined;

const browser = process.env.CHROMIUM_BIN ?? (
  process.platform === "win32"
    ? join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")
    : existsSync("/usr/lib/chromium/chromium") ? "/usr/lib/chromium/chromium" : "google-chrome"
);
const coverBundle = useVite ? undefined : (await build({
  entryPoints: ["test/character-cover.browser.ts"], bundle: true, platform: "browser", write: false,
})).outputFiles[0].contents;
const { promise: result, resolve, reject } = Promise.withResolvers();
let canaries = 0;
const server = createServer(async (request, response) => {
  if (request.url === "/result" && request.method === "POST") {
    let report = "";
    for await (const bytes of request) report += bytes;
    response.writeHead(204).end();
    resolve(report);
  } else if (localModel && request.url === "/real/chat/completions" && request.method === "POST") {
    const chunks = [];
    for await (const bytes of request) chunks.push(bytes);
    const upstream = await fetch(new URL("/v1/chat/completions", localModel), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: Buffer.concat(chunks),
    });
    response.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "application/json" });
    if (upstream.body) for await (const chunk of upstream.body) response.write(chunk);
    response.end();
  } else if ((workbenchSuite || artSuite) && request.url === "/blocked-resource") {
    canaries++;
    response.writeHead(204).end();
  } else if (appSuite && request.url === "/workbench-app") {
    const html = await vite.transformIndexHtml("/workbench-app", readFileSync("index.html", "utf8"));
    response.writeHead(200, { "content-type": "text/html;charset=UTF-8" }).end(html);
  } else if (request.url === "/") {
    const entry = phase24Suite ? '<script type="module" src="/test/phase-24.browser.ts' + (localModel ? '?real=1' : '') + '"></script>'
      : artPerformance ? '<script type="module" src="/test/phase-41.performance.ts"></script>'
      : artSuite ? '<script type="module" src="/test/phase-41.browser.ts"></script>'
      : protocolSuite ? '<script type="module" src="/test/output-protocol.browser.ts"></script>'
      : workbenchSuite ? '<script type="module" src="/test/regex-workbench.browser.ts"></script>'
      : workerSuite ? '<script type="module" src="/test/regex.browser.ts"></script>' : '<script defer src="/test.js"></script>';
    response.writeHead(200, { "content-type": "text/html;charset=UTF-8" }).end('<!doctype html><meta charset="utf-8">' + entry);
  } else if (vite) {
    vite.middlewares(request, response, () => response.writeHead(404).end());
  } else if (request.url === "/test.js") {
    response.writeHead(200, { "content-type": "application/javascript" }).end(coverBundle);
  } else {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const profile = join(temp, "profile");
const child = spawn(browser, [
  "--headless", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--disable-background-networking",
  ...(process.env.CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
  ...(artPerformance ? ["--enable-precise-memory-info", "--window-size=1440,900"] : []),
  "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port + "/",
], { stdio: ["ignore", "ignore", "pipe"] });
let diagnostics = "";
child.stderr.on("data", (part) => { diagnostics = (diagnostics + part).slice(-1600); });
child.on("error", reject);
child.on("exit", (code) => reject(new Error("Chromium 已退出（" + code + "）。" + diagnostics)));
const timeout = setTimeout(() => reject(new Error("Chromium 测试超时。" + diagnostics)), artPerformance ? 240_000 : localModel ? 180_000 : appSuite ? 90_000 : 30_000);
try {
  const report = await result;
  if (appSuite) {
    const data = JSON.parse(report);
    assert.equal(data.status, "PASS", data.error);
    assert.equal(canaries, 0, "A resource request left the preview.");
    console.log((artPerformance ? "Phase 4.1 performance" : artSuite ? "Phase 4.1" : phase24Suite ? "Phase 2.4" : protocolSuite ? "Output protocols" : "Regex Workbench") +
      " passed in Chromium: " + JSON.stringify(data.metrics));
  } else {
    assert.equal(report, "PASS");
    console.log(workerSuite
    ? "Regex Worker tests passed in Chromium: timeout, cancellation, recovery, errors and large literal output."
    : "PNG cover tests passed in Chromium: JPEG, transparent WebP, dual card data and persisted original.");
  }
} finally {
  clearTimeout(timeout);
  server.closeAllConnections();
  server.close();
  await vite?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
