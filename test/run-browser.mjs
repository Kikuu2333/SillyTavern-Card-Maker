import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { createServer as createViteServer } from "vite";

const workerSuite = process.argv[2] === "regex";
const temp = mkdtempSync(join(tmpdir(), "stcm-browser-"));
const vite = workerSuite ? await createViteServer({
  cacheDir: join(temp, "vite"), configFile: false, appType: "custom",
  server: { middlewareMode: true, hmr: false },
}) : undefined;

const browser = process.env.CHROMIUM_BIN ?? (
  process.platform === "win32"
    ? join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")
    : existsSync("/usr/lib/chromium/chromium") ? "/usr/lib/chromium/chromium" : "google-chrome"
);
const coverBundle = workerSuite ? undefined : (await build({
  entryPoints: ["test/character-cover.browser.ts"], bundle: true, platform: "browser", write: false,
})).outputFiles[0].contents;
const { promise: result, resolve, reject } = Promise.withResolvers();
const server = createServer(async (request, response) => {
  if (request.url === "/result" && request.method === "POST") {
    let report = "";
    for await (const bytes of request) report += bytes;
    response.writeHead(204).end();
    resolve(report);
  } else if (request.url === "/") {
    const entry = workerSuite ? '<script type="module" src="/test/regex.browser.ts"></script>' : '<script defer src="/test.js"></script>';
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
  "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port + "/",
], { stdio: ["ignore", "ignore", "pipe"] });
let diagnostics = "";
child.stderr.on("data", (part) => { diagnostics = (diagnostics + part).slice(-1600); });
child.on("error", reject);
child.on("exit", (code) => reject(new Error("Chromium 已退出（" + code + "）。" + diagnostics)));
const timeout = setTimeout(() => reject(new Error("Chromium 测试超时。" + diagnostics)), 30_000);
try {
  const report = await result;
  assert.equal(report, "PASS");
  console.log(workerSuite
    ? "Regex Worker tests passed in Chromium: timeout, cancellation, recovery, errors and large literal output."
    : "PNG cover tests passed in Chromium: JPEG, transparent WebP, dual card data and persisted original.");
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
