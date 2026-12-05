import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import {
  scanWorkspace, resolveWorkspaceSelection, formatWorkspaceContext,
} from "./tmp-workspaceFiles.mjs";
import { createAttachmentMessage, toRequestMessages } from "./tmp-messageContent.mjs";
import { chatStream } from "./tmp-chat.mjs";

const file = (name) => ({ name, isFile: true, isDirectory: false, isSymlink: false });
const dir = (name) => ({ ...file(name), isFile: false, isDirectory: true });
const folders = {
  ROOT: [dir("组织"), file("独有.md"), dir("历史"), { ...dir("循环"), isSymlink: true }, file("图.png")],
  "ROOT/历史": [dir("第一帝国")],
  "ROOT/历史/第一帝国": [file("概述.md"), dir("更深")],
  "ROOT/历史/第一帝国/更深": [file("年表.txt")],
  "ROOT/组织": [file("概述.md"), { ...file("外部.txt"), isSymlink: true }],
};
const io = {
  join: async (path, name) => `${path}/${name}`,
  readDir: async (path) => {
    if (!folders[path]) throw new Error(`unexpected directory ${path}`);
    return [...folders[path]];
  },
};
const config = { path: "ROOT", included: [] };

test("defaults, root-only and unlimited scans handle paths and skipped links", async () => {
  const defaults = await scanWorkspace(config, io);
  assert.equal(defaults.depthLimitReached, true);
  assert.deepEqual(defaults.files.map((f) => f.relativePath), [
    "历史/第一帝国/概述.md", "独有.md", "组织/概述.md",
  ]);
  const root = await scanWorkspace({ ...config, maxDepth: 0 }, io);
  assert.deepEqual(root.files.map((f) => f.relativePath), ["独有.md"]);
  const full = await scanWorkspace({ ...config, maxFiles: null, maxDepth: null }, io);
  assert.equal(full.depthLimitReached, false);
  assert.equal(full.fileLimitReached, false);
  assert.equal(full.files.length, 4);
  assert.deepEqual(full.failedDirectories, []);
});

test("reports omitted files only when the scan encounters another candidate", async () => {
  for (const [maxFiles, reached] of [[1, true], [4, false]]) {
    const result = await scanWorkspace({ ...config, maxFiles, maxDepth: null }, io);
    assert.equal(result.files.length, maxFiles);
    assert.equal(result.fileLimitReached, reached);
  }
  const many = { ...io, readDir: async () => Array.from({ length: 61 }, (_, i) => file(`${i}.txt`)) };
  assert.equal((await scanWorkspace(config, many)).files.length, 60);
  await assert.rejects(scanWorkspace({ ...config, path: "missing" }, io), /unexpected directory/);
  await assert.rejects(scanWorkspace(config, io, AbortSignal.abort()), { name: "AbortError" });
});

test("legacy migration requires a unique match and a complete directory scan", async () => {
  const legacy = { ...config, included: ["概述.md", "年表.txt", "独有.md", "组织\\概述.md"] };
  const limited = await scanWorkspace(config, io);
  assert.deepEqual(resolveWorkspaceSelection(legacy, limited), {
    paths: ["组织/概述.md"], unresolved: ["概述.md", "年表.txt", "独有.md"],
  });
  const full = await scanWorkspace({ ...config, maxDepth: null }, io);
  const migrated = resolveWorkspaceSelection(legacy, full);
  assert.deepEqual(migrated, {
    paths: ["历史/第一帝国/更深/年表.txt", "独有.md", "组织/概述.md"], unresolved: ["概述.md"],
  });
  const restored = JSON.parse(JSON.stringify({
    ...config, maxDepth: null, maxFiles: 4, selectionVersion: 1, included: migrated.paths,
    unresolvedLegacy: migrated.unresolved,
  }));
  assert.equal(restored.maxDepth, null);
  assert.equal(restored.maxFiles, 4);
  assert.deepEqual(resolveWorkspaceSelection(restored, limited), migrated);
  const unreadable = await scanWorkspace({ ...config, maxDepth: null }, {
    ...io,
    readDir: async (path) => {
      if (path === "ROOT/历史") throw new Error("denied");
      return io.readDir(path);
    },
  });
  assert.deepEqual(unreadable.failedDirectories, ["历史"]);
  assert.ok(resolveWorkspaceSelection(legacy, unreadable).unresolved.includes("概述.md"));
});

test("new attachment history and each provider request contain the complete selected texts", async (t) => {
  const attachment = "附件".repeat(250_001) + "\n附件尾";
  const first = "历史".repeat(200_001) + "\n历史尾";
  const second = "组织".repeat(40_001) + "\n组织尾";
  const history = JSON.parse(JSON.stringify([createAttachmentMessage("file-1", "长文.md", attachment)]));
  const messages = toRequestMessages(history);
  assert.equal(messages[0].content, `【附件 长文.md】\n${attachment}`);
  const system = formatWorkspaceContext([
    { relativePath: "历史/第一帝国/概述.md", text: first },
    { relativePath: "组织/概述.md", text: second },
  ]);
  assert.equal(system, `\n\n【工作区文件】\n文件 历史/第一帝国/概述.md：\n${first}\n\n文件 组织/概述.md：\n${second}`);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected network request"); });
  try {
    for (const type of ["openai", "anthropic", "gemini"]) {
      let body;
      globalThis.window = {
        confirm: () => true,
        fetch: async (_url, init) => {
          body = JSON.parse(init.body);
          return new Response("", { status: 413, statusText: "Payload Too Large" });
        },
      };
      await assert.rejects(chatStream({
        profile: { type, baseUrl: "https://example.invalid", apiKey: "fixture" },
        model: "fixture", system, messages, onDelta: () => {},
      }), /413 Payload Too Large/);
      assert.equal(body.system ?? body.systemInstruction?.parts[0].text ?? body.messages[0].content, system);
      assert.equal(body.contents?.[0].parts[0].text ?? body.messages.at(-1).content, messages[0].content);
    }
  } finally {
    delete globalThis.window;
  }
});

test("ACL enables read_dir without changing existing filesystem scope or app identity", async () => {
  const capability = JSON.parse(await readFile("src-tauri/capabilities/default.json", "utf8"));
  for (const permission of ["read-dir", "read-text-file", "write-text-file", "write-file", "exists", "mkdir"])
    assert.ok(capability.permissions.includes(`fs:allow-${permission}`));
  assert.deepEqual(capability.permissions.find((p) => p.identifier === "fs:scope").allow, [{ path: "**" }]);
  const tauri = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  assert.equal(tauri.identifier, "com.cardmaker.dev");
  assert.ok(tauri.bundle.targets.includes("nsis"));
});


test("主窗口交由 WebView 处理 HTML 拖放", async () => {
  const tauri = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  const mainWindow = tauri.app.windows.find((window) => (window.label ?? "main") === "main");
  assert.equal(mainWindow.dragDropEnabled, false);
});
