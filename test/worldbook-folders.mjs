import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addFolder, deleteFolder, indexWorldBook, moveEntries, moveFolder, renameFolder, reorderEntry, reorderFolder,
} from "./tmp-worldbook-folders.mjs";
import {
  copyWorldBook, loadWorldBooks, normalizeWorldBook, readWorldBookBackup, worldBookBackupText,
} from "./tmp-worldbook-worldbookData.mjs";
import { parseWorldBook, worldBookToJsonText } from "./tmp-worldbook-worldbook.mjs";

const ids = (items) => items.map(({ id }) => id);
const folder = (id, parentId = null) => ({ id, name: id, parentId });
const organization = (book) => ({
  folders: book.folders,
  entries: book.entries.map(({ id, folderId, displayOrder }) => ({ id, folderId, displayOrder })),
});

function example() {
  const book = normalizeWorldBook({
    id: "book",
    name: "合成设定",
    entries: [
      { id: "e1", name: "第一条", keys: ["甲"], content: "合成文本", order: 4, position: 4 },
      { id: "e2", name: "第二条", keys: ["乙"], content: "合成文本", order: 4, enabled: false },
      { id: "e3", name: "第三条", keys: ["丙"], content: "合成文本", order: 4, constant: true },
      { id: "e4", name: "第四条" },
    ],
  });
  return [folder("a"), folder("b", "a"), folder("c", "b"), folder("d")]
    .reduce((result, child) => addFolder(result, child), book);
}

test("旧版列表、旧版单本及空列表兼容，迁移可重复执行", () => {
  const single = { id: "old", entries: [{ id: "e", keys: ["昔"], content: "旧正文", extra: { x: 1 } }] };
  for (const workspace of [{ worldbooks: [single] }, { worldbook: single }, { worldbooks: [], worldbook: single }]) {
    const migrated = loadWorldBooks(workspace);
    assert.equal(migrated[0].id, "old");
    assert.deepEqual(migrated[0].folders, []);
    assert.equal(migrated[0].entries[0].folderId, null);
    assert.equal(migrated[0].entries[0].id, "e");
    assert.equal(migrated[0].entries[0].content, "旧正文");
    assert.deepEqual(loadWorldBooks({ worldbooks: migrated }), migrated);
  }
  assert.deepEqual(loadWorldBooks({ worldbooks: [] }), []);
});

test("创建多级文件夹、重命名与同级排序", () => {
  const book = example();
  assert.deepEqual(ids(indexWorldBook(book).folderPath("c")), ["a", "b", "c"]);
  assert.deepEqual(ids(book.entries), ["e1", "e2", "e3", "e4"]);
  assert.equal(addFolder(book, folder("orphan", "missing")), book);
  const moved = moveEntries(book, new Set(["e2"]), "c");
  const renamed = renameFolder(moved, "b", "  乙  ");
  assert.equal(renamed.entries, moved.entries);
  assert.deepEqual(indexWorldBook(renamed).entryPath("e2").map((f) => f.name), ["a", "乙", "c"]);
  assert.deepEqual(ids(indexWorldBook(reorderFolder(renamed, "d", -1)).children.get(null)), ["d", "a"]);
});

test("条目跨目录及批量移动、目录内排序和返回根目录保留底层顺序及参数", () => {
  const book = example();
  const start = worldBookToJsonText(book);
  let next = moveEntries(book, new Set(["e1", "e3", "missing"]), "c");
  next = moveEntries(next, new Set(["e2"]), "c", "e1");
  assert.deepEqual(ids(indexWorldBook(next).displayEntries("c")), ["e2", "e1", "e3"]);
  next = moveEntries(next, new Set(["e2"]), "c", null);
  assert.deepEqual(ids(indexWorldBook(next).displayEntries("c")), ["e1", "e3", "e2"]);
  next = moveEntries(next, new Set(["e2", "e3"]), null);
  assert.deepEqual(ids(indexWorldBook(next).displayEntries(null)), ["e4", "e2", "e3"]);
  assert.deepEqual(ids(next.entries), ids(book.entries));
  assert.equal(moveEntries(next, new Set(["e1"]), "unknown"), next);
  assert.equal(moveEntries(next, new Set(["e1"]), null, "e1"), next);
  assert.equal(worldBookToJsonText(next), start);
});

test("根目录与子文件夹支持四种显示排序，标准导出与内部 ID 保持一致", () => {
  for (const directory of [null, "c"]) {
    const initial = directory === null ? example() : moveEntries(example(), new Set(["e1", "e2", "e3"]), directory);
    const view = (book) => ids(indexWorldBook(book).displayEntries(directory));
    const original = worldBookToJsonText(initial);
    const allIds = ids(initial.entries);
    const first = reorderEntry(initial, "e2", "up");
    assert.deepEqual(view(first), ["e2", "e1", "e3", ...(directory === null ? ["e4"] : [])]);
    assert.equal(reorderEntry(first, "e2", "up"), first);
    assert.equal(reorderEntry(first, "e2", "top"), first);
    const second = reorderEntry(first, "e2", "down");
    assert.deepEqual(view(second), view(initial));
    const last = reorderEntry(second, "e2", "bottom");
    assert.equal(view(last).at(-1), "e2");
    assert.equal(reorderEntry(last, "e2", "bottom"), last);
    assert.equal(reorderEntry(last, "e2", "down"), last);
    const top = reorderEntry(last, "e2", "top");
    assert.equal(view(top)[0], "e2");
    assert.equal(reorderEntry(top, "invalid", "up"), top);
    for (const book of [first, second, last, top]) {
      assert.equal(worldBookToJsonText(book), original);
      assert.deepEqual(ids(book.entries), allIds);
      assert.deepEqual(book.entries.map((e) => e.folderId), initial.entries.map((e) => e.folderId));
      assert.deepEqual(view(normalizeWorldBook(JSON.parse(JSON.stringify(book)))), view(book));
      assert.deepEqual(view(readWorldBookBackup(worldBookBackupText(book))), view(book));
    }
  }
});

test("移动整棵树并阻止自引用、移入后代和无效目录", () => {
  const book = moveEntries(example(), new Set(["e1"]), "c");
  assert.equal(moveFolder(book, "a", "a"), book);
  assert.equal(moveFolder(book, "a", "c"), book);
  assert.equal(moveFolder(book, "a", "unknown"), book);
  const moved = moveFolder(book, "b", "d");
  assert.deepEqual(ids(indexWorldBook(moved).entryPath("e1")), ["d", "b", "c"]);
  assert.equal(moved.entries, book.entries);
  assert.equal(worldBookToJsonText(moved), worldBookToJsonText(book));
});

test("修复损坏的父引用和重复条目 ID，所有条目仍可访问", () => {
  const damaged = normalizeWorldBook({
    id: "old",
    folders: [folder("a", "b"), folder("b", "a"), folder("c", "missing"), folder("d", "d"), folder("a")],
    entries: [{ id: "e", folderId: "a" }, { id: "e", folderId: "b" }, { id: "o", folderId: "missing" }],
  });
  assert.deepEqual(ids([...indexWorldBook(damaged).walk(null)].map(({ folder }) => folder)).sort(), ["a", "b", "c", "d"]);
  assert.equal(damaged.entries[0].folderId, "a");
  assert.equal(damaged.entries[1].folderId, "b");
  assert.equal(damaged.entries[2].folderId, null);
  assert.equal(new Set(ids(damaged.entries)).size, 3);
  assert.deepEqual(normalizeWorldBook(damaged), damaged);
});

test("删除非空目录默认可保留内容，显式递归删除仅删除目标范围", () => {
  let book = moveEntries(example(), new Set(["e1"]), "b");
  book = moveEntries(book, new Set(["e2"]), "c");
  book = moveEntries(book, new Set(["e3"]), "a");
  const index = indexWorldBook(book);
  assert.deepEqual(index.counts.get("b"), { folders: 1, entries: 2 });
  assert.deepEqual(index.counts.get(null), { folders: 4, entries: 4 });
  const kept = deleteFolder(book, "b", "keep");
  assert.deepEqual(ids(indexWorldBook(kept).entryPath("e1")), ["a"]);
  assert.deepEqual(ids(indexWorldBook(kept).entryPath("e2")), ["a", "c"]);
  assert.deepEqual(ids(indexWorldBook(kept).displayEntries("a")), ["e3", "e1"]);
  assert.equal(worldBookToJsonText(kept), worldBookToJsonText(book));
  const removed = deleteFolder(book, "b", "recursive");
  assert.deepEqual(ids(removed.folders), ["a", "d"]);
  assert.deepEqual(ids(removed.entries), ["e3", "e4"]);
  assert.equal(deleteFolder(book, "none", "recursive"), book);
});

test("从多个目录与单条选择获取参考资料，按稳定 ID 去重", () => {
  let book = moveEntries(example(), new Set(["e3"]), "a");
  book = moveEntries(book, new Set(["e1", "e2"]), "c");
  const index = indexWorldBook(book);
  assert.deepEqual(ids(index.entriesInFolder("a")), ["e3"]);
  assert.deepEqual(ids(index.entriesInFolder("a", true)), ["e1", "e2", "e3"]);
  assert.deepEqual(ids(index.entriesInFolder(null)), ["e4"]);
  assert.deepEqual(ids(index.resolveSelection(["a", "b", "c", "wrong"], ["e1", "e4", "wrong"])), ids(book.entries));
  assert.deepEqual(ids(index.resolveSelection([null, "a"], ["e4"])), ids(book.entries));
});

test("标准导出包含嵌套条目，保留次要关键词、位置、递归、优先级及未知扩展", () => {
  const standard = {
    name: "ST",
    custom_book: { value: true },
    entries: {
      0: {
        uid: 0, key: ["blue"], keysecondary: ["red"], content: "Synthetic",
        comment: "A", order: 88, disable: true, selective: true, selectiveLogic: 2,
        constant: false, position: 4, depth: 7, excludeRecursion: true, preventRecursion: true,
        delayUntilRecursion: 3, groupWeight: 55, vectorized: true, priority: 18,
        extensions: { test: { custom: true } }, other_unknown: ["synthetic"],
      },
      1: { uid: 1, key: [], keysecondary: [], content: "Second", position: 7, outletName: "synthetic" },
    },
  };
  const imported = parseWorldBook(JSON.stringify(standard));
  assert.ok(imported.entries.every((entry) => entry.folderId === null));
  let current = addFolder(imported, folder("outer"));
  current = addFolder(current, folder("inner", "outer"));
  current = moveEntries(current, new Set(ids(current.entries)), "inner");
  current = moveEntries(current, new Set([current.entries[1].id]), "inner", current.entries[0].id);
  assert.equal(worldBookToJsonText(current), worldBookToJsonText(imported));
  const output = JSON.parse(worldBookToJsonText(current));
  assert.equal(Object.keys(output.entries).length, 2);
  assert.equal(output.folders, undefined);
  for (const [index, entry] of Object.entries(standard.entries)) {
    for (const [key, value] of Object.entries(entry)) assert.deepEqual(output.entries[index][key], value, key);
    assert.equal(output.entries[index].folderId, undefined);
    assert.equal(output.entries[index].displayOrder, undefined);
  }
  assert.deepEqual(output.custom_book, standard.custom_book);
});

test("新建空白条目与旧版 null 关键词从存档安全导出，次要关键词保持独立", () => {
  const old = normalizeWorldBook({
    id: "legacy",
    entries: [
      { id: "first", keys: [null], extra: { keysecondary: [null] } },
      { id: "second", keys: ["主一", null, "主二", 0, ""], extra: { keysecondary: [null, "次一"], selective: false } },
      { id: "third", keys: ["甲", "乙"], extra: { secondary_keys: [null, "丙"] } },
    ],
  });
  const output = JSON.parse(worldBookToJsonText(old)).entries;
  assert.deepEqual(Object.values(output).map((e) => [e.key, e.keysecondary]), [
    [[], []], [["主一", "主二"], ["次一"]], [["甲", "乙"], ["丙"]],
  ]);
  assert.equal(output["1"].selective, false);
  assert.equal(output["2"].selective, false);
  assert.equal(output["2"].secondary_keys, undefined);
  assert.deepEqual(old.entries[1].secondaryKeys, ["次一"]);
  assert.deepEqual(old.entries[1].extra, {});
  assert.deepEqual(normalizeWorldBook(old), old);
});

test("保留旧版只设单边概率及华灯递归扩展回退，修复标准字段类型", () => {
  const imported = parseWorldBook(JSON.stringify({
    entries: {
      0: {
        key: ["α", null], keysecondary: [false, "β"], probability: 30,
        extensions: { exclude_recursion: true, prevent_recursion: false, delay_until_recursion: 3, custom: [1] },
      },
      1: { useProbability: true, depth: "invalid", groupOverride: {}, triggers: [null, "normal"], extensions: [] },
      2: { probability: null, useProbability: false, matchWholeWords: null, delayUntilRecursion: true },
    },
  }));
  const out = JSON.parse(worldBookToJsonText(imported)).entries;
  assert.deepEqual(out["0"].key, ["α"]);
  assert.deepEqual(out["0"].keysecondary, ["β"]);
  assert.equal(out["0"].selective, false);
  assert.equal(out["0"].probability, 30);
  assert.equal(out["0"].useProbability, undefined);
  for (const field of ["excludeRecursion", "preventRecursion", "delayUntilRecursion"]) {
    assert.equal(out["0"][field], undefined);
  }
  assert.deepEqual(out["0"].extensions, imported.entries[0].extra.extensions);
  assert.equal(out["1"].useProbability, true);
  assert.equal(out["1"].probability, undefined);
  assert.equal(out["1"].depth, 4);
  assert.equal(out["1"].groupOverride, false);
  assert.deepEqual(out["1"].triggers, ["normal"]);
  assert.equal(out["1"].extensions, undefined);
  assert.equal(out["2"].probability, null);
  assert.equal(out["2"].useProbability, false);
  assert.equal(out["2"].matchWholeWords, null);
  assert.equal(out["2"].delayUntilRecursion, true);
});

test("编辑器备份往返保留内部 ID、空目录、显示顺序和扩展", () => {
  const book = moveEntries(example(), new Set(["e2", "e1"]), "c");
  const backup = worldBookBackupText(book);
  const restored = readWorldBookBackup(backup);
  assert.notEqual(restored.id, book.id);
  assert.deepEqual({ ...restored, id: book.id }, book);
  assert.deepEqual(ids(indexWorldBook(restored).displayEntries("c")), ["e2", "e1"]);
  assert.throws(() => readWorldBookBackup(worldBookToJsonText(book)), /编辑器/);
  assert.throws(() => parseWorldBook(backup), /世界书 JSON/);
  assert.throws(() => readWorldBookBackup(backup.replace('"version": 1', '"version": 2')), /版本/);
});

test("复制世界书生成独立 ID，写盘重载后保留关系与第一批工作区数据", async (t) => {
  let book = moveEntries(example(), new Set(["e1", "e2"]), "c");
  book = reorderEntry(book, "e2", "top");
  const copy = copyWorldBook(book);
  assert.notEqual(copy.id, book.id);
  assert.ok(copy.entries.every((entry) => !ids(book.entries).includes(entry.id)));
  assert.ok(copy.folders.every((f) => !ids(book.folders).includes(f.id)));
  assert.deepEqual(indexWorldBook(copy).entryPath(copy.entries[0].id).map((f) => f.name), ["a", "b", "c"]);
  assert.deepEqual(indexWorldBook(copy).displayEntries(copy.entries[0].folderId).map((e) => e.name), ["第二条", "第一条"]);

  const unrelated = {
    workspaces: { worldbook: { path: "/synthetic", included: ["nested/a.txt"], maxDepth: null, selectionVersion: 1 } },
    apiProfiles: [{ id: "synthetic", name: "测试配置" }],
    chatSessions: { worldbook: { sessions: [{ id: "test", messages: [{ content: "合成附件".repeat(6000) }] }] } },
  };
  const initial = JSON.stringify({ ...unrelated, worldbook: book });
  const disk = new Map([["stcm.workspace", initial]]);
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (_key, run) => run() } });
  t.after(() => { delete navigator.locks; });
  globalThis.localStorage = { getItem: (key) => disk.get(key) ?? null, setItem: (key, json) => disk.set(key, json) };
  const first = await import("./tmp-worldbook-workspace.mjs?first");
  await first.loadWorkspace();
  await first.updateWorkspace({ worldbooks: [book, copy], worldbook: undefined, activeWorldBookId: copy.id });
  const second = await import("./tmp-worldbook-workspace.mjs?second");
  const saved = await second.loadWorkspace();
  assert.equal(disk.get("stcm.workspace.recovery"), initial);
  const reloaded = loadWorldBooks(saved);
  assert.equal(saved.activeWorldBookId, copy.id);
  assert.deepEqual(organization(reloaded[0]), organization(book));
  assert.deepEqual(organization(reloaded[1]), organization(copy));
  await second.updateWorkspace({ worldbooks: reloaded.filter((b) => b.id !== book.id) });
  assert.deepEqual(loadWorldBooks(JSON.parse(disk.get("stcm.workspace"))), [copy]);
  await second.updateWorkspace({ worldbooks: [], activeWorldBookId: undefined });
  const empty = JSON.parse(disk.get("stcm.workspace"));
  assert.deepEqual(loadWorldBooks(empty), []);
  for (const [key, value] of Object.entries(unrelated)) assert.deepEqual(empty[key], value);
});

test("800 条目及 1,500 层目录从迁移到遍历无需递归调用栈", () => {
  const folders = Array.from({ length: 1500 }, (_, i) => folder(`f${i}`, i > 0 ? `f${i - 1}` : null));
  const entries = Array.from({ length: 800 }, (_, i) => ({ id: `e${i}`, folderId: `f${700 + i}`, content: "合成资料" }));
  const book = normalizeWorldBook({ id: "large", folders, entries });
  const index = indexWorldBook(book);
  assert.equal(index.counts.get("f0").entries, 800);
  assert.equal([...index.walk(null)].length, 1500);
  assert.equal(index.entryPath("e799").length, 1500);
  assert.equal(index.resolveSelection(["f0", "f800"], ["e799"]).length, 800);
  assert.equal(moveFolder(book, "f0", "f1499"), book);
  assert.equal(deleteFolder(book, "f700", "recursive").entries.length, 0);
});
