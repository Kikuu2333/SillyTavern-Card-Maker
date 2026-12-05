import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeWorldBookAuthoring, planWorldBookOperations } from "./tmp-book-ai-aiOperations.mjs";
import { undoWorldBookOperations } from "./tmp-book-ai-undoAiOperations.mjs";
import { buildAuthoringContext, DEFAULT_LINK_INJECTION, worldBookInventory } from "./tmp-book-ai-authoringContext.mjs";
import { worldBookOperationRules } from "./tmp-book-ai-prompts.mjs";
import { indexWorldBook, moveEntries, reorderEntry, reorderFolder } from "./tmp-book-ai-folders.mjs";
import { worldBookToJsonText } from "./tmp-book-ai-worldbook.mjs";

const entry = (id, folderId = null, extra = {}) => ({
  id, folderId, name: "重名条目", keys: ["主"], secondaryKeys: ["次"], content: id + "-正文",
  enabled: true, selective: true, constant: false, order: 100, position: "before", extra: {}, ...extra,
});
const folder = (id, name, parentId = null) => ({ id, name, parentId });
const empty = () => ({ id: "book", name: "测试书", folders: [], entries: [] });
const nested = () => ({
  ...empty(),
  folders: [folder("north", "北方"), folder("south", "南方"), folder("n-loc", "地点", "north"), folder("s-loc", "地点", "south")],
  entries: [entry("north-entry", "n-loc"), entry("south-entry", "s-loc"), entry("another", "s-loc")],
});
const add = (name, folderId = null) => ({ op: "create_entry", folderId, fields: { name, content: name + "-正文" } });
const revise = (id, content) => ({ op: "update_entry", id, fields: { content } });
const plan = (book, operations, settings = {}, current = book) =>
  planWorldBookOperations({ bookId: book.id, operations }, book, current, normalizeWorldBookAuthoring(settings));

test("空书可新增多条，真实 ID 由程序分配，输入与原书无变更", () => {
  const book = empty();
  const operations = [add("新一"), add("新二")];
  const result = plan(book, operations);
  assert.deepEqual([result.valid, result.failed, result.unchanged], [2, 0, 0]);
  assert.deepEqual(result.after.entries.map(({ name }) => name), ["新一", "新二"]);
  assert.equal(new Set(result.after.entries.map(({ id }) => id)).size, 2);
  assert.ok(result.after.entries.every(({ id, folderId }) => id && folderId === null));
  assert.deepEqual(undoWorldBookOperations(result.after, result), book);
  assert.deepEqual(book, empty());
  assert.deepEqual(operations, [add("新一"), add("新二")]);
});

test("多级目录和同名对象按 ID 区分，一次新增、修改、移动并重命名", () => {
  const book = nested();
  const result = plan(book, [
    add("北部新增", "n-loc"), add("南部新增", "s-loc"), revise("south-entry", "南部修改"),
    { op: "move_entry", id: "north-entry", folderId: "s-loc" },
    { op: "rename_folder", id: "n-loc", name: "城市" },
  ]);
  assert.equal(result.valid, 5);
  assert.equal(result.failed, 0);
  assert.deepEqual(result.after.entries.map(({ folderId }) => folderId), ["s-loc", "s-loc", "s-loc", "n-loc", "s-loc"]);
  assert.equal(result.after.entries[0].content, "north-entry-正文");
  assert.equal(result.after.entries[1].content, "南部修改");
  assert.equal(result.after.folders[2].name, "城市");
  assert.equal(result.after.folders[3].name, "地点");
  assert.match(result.rows[0].detail, /北方 \/ 地点/);
  assert.match(result.rows[1].detail, /南方 \/ 地点/);
  assert.match(result.rows[3].detail, /北方.*→.*南方/);
  assert.deepEqual(undoWorldBookOperations(result.after, result), book);
});

test("新建父子目录并放入新条目，临时引用与真实 ID 分开，循环和缺失引用拒绝", () => {
  const book = nested();
  const ops = [
    { op: "create_folder", tempId: "region", name: "新区", parentId: "north" },
    { op: "create_folder", tempId: "places", name: "地点", parentId: { tempId: "region" } },
    add("新地点", { tempId: "places" }),
    { op: "create_folder", tempId: "self", name: "非法", parentId: { tempId: "self" } },
    { op: "create_folder", tempId: "a", name: "循环一", parentId: { tempId: "b" } },
    { op: "create_folder", tempId: "b", name: "循环二", parentId: { tempId: "a" } },
    add("无目标", { tempId: "a" }),
  ];
  const result = plan(book, ops, { allowCreateFolders: true });
  assert.deepEqual([result.valid, result.failed], [3, 4]);
  const saved = result.after.entries.at(-1);
  assert.deepEqual(indexWorldBook(result.after).entryPath(saved.id).map(({ name }) => name), ["北方", "新区", "地点"]);
  assert.ok(result.after.folders.every(({ id }) => !["region", "places", "a", "b"].includes(id)));
  assert.match(result.rows[3].detail, /循环/);
  assert.deepEqual(undoWorldBookOperations(result.after, result), book);
  const blocked = plan(book, ops.slice(0, 3));
  assert.deepEqual([blocked.valid, blocked.failed], [0, 3]);
  assert.equal(blocked.after, book);
});

test("新增支持强制根目录和指定目录，不会因无效指定悄悄落根", () => {
  const book = nested();
  assert.equal(plan(book, [add("根", "s-loc")], { placement: "root" }).after.entries.at(-1).folderId, null);
  assert.equal(plan(book, [add("固定", "s-loc")], { placement: "folder", folderId: "n-loc" }).after.entries.at(-1).folderId, "n-loc");
  for (const folderId of [null, "lost", "external"]) {
    assert.equal(plan(book, [add("失效", "s-loc")], { placement: "folder", folderId }).failed, 1);
  }
  assert.equal(plan(book, [add("未知", "external")]).failed, 1);
  assert.equal(plan(book, [add("错误", 1)]).failed, 1);
});

test("目录排序与移动不影响稳定定位，发送后同字段手改拒绝，其他手改保留", () => {
  const book = nested();
  const moved = reorderEntry(moveEntries(book, new Set(["north-entry"]), "s-loc"), "north-entry", "top");
  const live = { ...moved, entries: moved.entries.map((item) => item.id === "south-entry" ? { ...item, content: "用户编辑" } : item) };
  const result = plan(book, [revise("north-entry", "精确命中"), revise("south-entry", "不应覆盖"), add("另一个")], {}, live);
  assert.deepEqual([result.valid, result.failed], [2, 1]);
  assert.equal(result.after.entries[0].folderId, "s-loc");
  assert.equal(result.after.entries[0].content, "精确命中");
  assert.equal(result.after.entries[1].content, "用户编辑");
  assert.match(result.rows[1].detail, /发送后字段已修改/);
});

test("复现实机虚构 UUID 与旧 ID，其他书引用及过期快照新对象均不能写入", () => {
  const book = nested();
  const stale = { ...book, entries: [...book.entries, entry("old-removal")] };
  const current = { ...book, entries: [...book.entries, entry("created-after-send")] };
  const ids = ["1a2b3c4d-0002-4000-8000-000000000002", "1a2b3c4d-0003-4000-8000-000000000003",
    "old-removal", "external-entry", "created-after-send"];
  const legacy = planWorldBookOperations({ entries: [...ids.map((id) => ({ id, content: "不应写入" })),
    { name: "旧协议新增", content: "合法新增" }] }, stale, current, normalizeWorldBookAuthoring());
  assert.deepEqual([legacy.valid, legacy.failed], [1, 5]);
  for (const [i, id] of ids.entries()) assert.equal(legacy.rows[i].target, id);
  assert.deepEqual(legacy.after.entries.slice(0, -1), current.entries);
  assert.equal(legacy.after.entries.at(-1).name, "旧协议新增");
  const cross = planWorldBookOperations({ bookId: "external", operations: [revise("north-entry", "错误")] }, book, book, normalizeWorldBookAuthoring());
  assert.equal(cross.after, book);
  assert.match(cross.rows[0].detail, /目标世界书不匹配/);
  const perOp = plan(book, [{ ...revise("north-entry", "错误"), bookId: "external" }]);
  assert.equal(perOp.failed, 1);
  assert.equal(perOp.after, book);
  assert.equal(plan(book, [{ op: "update_entry", id: "", fields: { content: "未知" } }]).failed, 1);
});

test("目录与条目归属上下文独立于正文，手选全文去重，外部引用只读", () => {
  const book = nested();
  book.entries[0].content = "长正文".repeat(1000) + "仅手选后全文结尾";
  const external = { ...empty(), id: "external", entries:[entry("external-entry", null, { content:"外部参考正文" })] };
  const manual = { mode: "manual", scopes: {
    book: { entries: ["north-entry"], folders: [], excluded: [] },
    external: { entries: ["external-entry"], folders: [], excluded: [] },
  } };
  const source = { workspace: "", skills: [], books: [book, external], cards: [], presets: [], links: [], injection: DEFAULT_LINK_INJECTION };
  const inventory = worldBookInventory(book);
  assert.equal(inventory.category, "structure");
  const data = JSON.parse(inventory.text.split("\n").at(-1));
  assert.deepEqual(data.folders.find(({ id }) => id === "n-loc").path, ["北方", "地点"]);
  assert.deepEqual(data.entries[0], { id: "north-entry", name: "重名条目", folderId: "n-loc" });
  assert.doesNotMatch(inventory.text, /正文|external-entry/);
  const text = buildAuthoringContext(source, { editable: book, editableBodies: "manual", manual }).map(({ text }) => text).join("");
  assert.equal((text.match(/仅手选后全文结尾/g) ?? []).length, 1);
  assert.doesNotMatch(text, /south-entry-正文/);
  assert.match(text, /仅供参考/);
  assert.match(text, /外部参考正文/);
  assert.doesNotMatch(text, /external-entry/);
  const rules = worldBookOperationRules(book.id, normalizeWorldBookAuthoring());
  assert.match(rules, /"bookId":"book"/);
  assert.match(rules, /create_entry.*folderId/);
});

test("撤销整组时保留新增条目的手改、回滚已有条目单个字段、保留占用的新文件夹", () => {
  const book = nested();
  const result = plan(book, [
    { op: "create_folder", tempId: "new", name: "新区", parentId: null },
    add("留下", { tempId: "new" }),
    add("撤销添加", { tempId: "new" }),
    { op: "move_entry", id: "north-entry", folderId: { tempId: "new" } },
    { ...revise("north-entry", "AI 修改"), fields: { name:"AI 名称", content:"AI 修改" } },
    { op: "rename_folder", id: "s-loc", name: "海滨" },
  ], { allowCreateFolders:true });
  const user = { ...result.after,
    entries: result.after.entries.map((item) => item.name === "留下" || item.id === "north-entry"
      ? { ...item, content: "用户手改" } : item),
    folders: result.after.folders.map((item) => item.id === "s-loc" ? { ...item, name: "用户改目录名" } : item),
  };
  const undone = undoWorldBookOperations(user, result);
  assert.equal(undone.entries.length, 4);
  assert.equal(undone.entries[0].name, "重名条目");
  assert.equal(undone.entries[0].content, "用户手改");
  assert.equal(undone.entries[0].folderId, "n-loc");
  assert.ok(undone.folders.some(({ name }) => name === "新区"));
  assert.ok(undone.folders.some(({ name }) => name === "用户改目录名"));
  assert.equal(undone.entries.at(-1).content, "用户手改");
});

test("撤销递归删除恢复原条目顺序且保留后续手工条目，保留内容删除也可撤销", () => {
  const book = nested();
  for (const mode of ["recursive", "keep"]) {
    const result = plan(book, [{ op: "delete_folder", id: "south", mode }, { op: "delete_entry", id: "north-entry" }]);
    assert.equal(result.valid, 2);
    assert.ok(result.rows.every(({ destructive }) => destructive));
    assert.match(result.rows[0].preview, /s-loc/);
    const manual = entry("manual");
    const user = { ...result.after, entries:[...result.after.entries, manual] };
    const undone = undoWorldBookOperations(user, result);
    assert.deepEqual(undone.entries, [...book.entries, manual]);
    assert.deepEqual([...indexWorldBook(undone).walk(null)], [...indexWorldBook(book).walk(null)]);
  }
});

test("整组撤销不改回随后手动移动的条目与手动排序过的新增目录", () => {
  const book = nested();
  const result = plan(book, [
    { op: "create_folder", name: "AI 新目录", parentId: null },
    { op: "move_entry", id: "north-entry", folderId: "s-loc" },
  ], { allowCreateFolders: true });
  const folderId = result.after.folders.at(-1).id;
  const moved = moveEntries(result.after, new Set(["north-entry"]), "north");
  const sorted = reorderFolder(moved, folderId, -1);
  const undone = undoWorldBookOperations(sorted, result);
  assert.equal(undone.entries.find(({ id }) => id === "north-entry").folderId, "north");
  assert.deepEqual([...indexWorldBook(undone).children.get(null)].map(({ id }) => id), ["north", folderId, "south"]);
});

test("未改变、全部失败和部分成功可分辨，操作记录与文件夹不进标准导出", () => {
  const book = nested();
  assert.equal(plan(book, []).unchanged, 1);
  assert.equal(plan(book, [revise("north-entry", "north-entry-正文")]).unchanged, 1);
  assert.equal(plan(book, [{ op: "unimplemented", id: "north-entry" }]).failed, 1);
  assert.equal(plan(book, [{ op: "update_entry", id: "north-entry", fields: { content: 4 } }]).failed, 1);
  const result = plan(book, [add("只导出条目", "s-loc"), revise("wrong", "失败")]);
  assert.deepEqual([result.valid, result.failed], [1, 1]);
  const out = JSON.parse(worldBookToJsonText(result.after));
  assert.equal(out.entries["3"].name, "只导出条目");
  assert.equal(out.folders, undefined);
  assert.equal(out.operations, undefined);
  assert.equal(out.entries["3"].folderId, undefined);
});
