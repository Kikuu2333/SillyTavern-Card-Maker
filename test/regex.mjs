import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCharacterCard } from "./tmp-regex-character.mjs";
import { prepareCharacterExport, renderCharacterPng } from "./tmp-regex-characterExport.mjs";
import { characterBatchFiles } from "./tmp-regex-characterBatchFiles.mjs";
import { readPngCard } from "./tmp-regex-pngcard.mjs";
import { loadWorkspace, updateWorkspace } from "./tmp-regex-workspace.mjs";
import { readRegexJson, regexJson } from "./tmp-regex-regex.mjs";
import { compileRegex, testRegex } from "./tmp-regex-regexTestEngine.mjs";
import { addFolder, moveEntries, moveFolder, indexWorldBook } from "./tmp-regex-folders.mjs";
import { writeBatchFiles } from "./tmp-regex-batchExport.mjs";
import {
  cardRegexAssociations, cardsReferencingRegexGroups, defaultRegexPackaging, normalizeRegexAssociations,
  packageCharacterRegex, prepareEditableCharacterRegex, resolveRegexAssociations,
} from "./tmp-regex-characterRegex.mjs";
import {
  copyRegexResource, createRegexResource, defaultTestOptions, mergeRegexLibrary, normalizeRegexLibrary,
  orderedRegexResources, readRegexLibraryBackup, regexBatchFiles, regexLibraryBackup,
  removeRegexResources, reorderIds, updateRegexResource,
} from "./tmp-regex-regexData.mjs";

const scriptRef = (id) => ({ kind: "script", id });
const groupRef = (id) => ({ kind: "group", id });
const blank = { entries: [], folders: [], groups: [] };
const script = {
  id: "client-id", scriptName: "合成脚本", findRegex: "/(?<key> X+)(!)?/g", replaceString: "${{match}}:$<key>:$2",
  trimStrings: [" "], placement: [1, 2, 0, 19, "custom"], disabled: false, markdownOnly: true, promptOnly: true,
  runOnEdit: false, substituteRegex: 0, minDepth: null, maxDepth: null, clientExtra: { option: 27 },
};
const originalBook = { name: "合成书", entries: [{ keys: ["keyword"], content: "合成条目", enabled: true, insertion_order: 1 }] };
const originalCard = () => parseCharacterCard(JSON.stringify({
  spec: "chara_card_v2",
  data: { name: "合成卡", description: "描述", first_mes: "开场", character_book: originalBook,
    nickname: "别名", extensions: { regex_scripts: [script], otherExtension: { x: true } } },
}));

test("独立正则对象、数组、未知枚举和 400,000+ 字符往返", () => {
  const html = "<script>globalThis.syntheticMarker = 1</script>" + "合成".repeat(200_100);
  const samples = [
    { ...script, replaceString: html, substituteRegex: 27 },
    { ...script, substituteRegex: "future", markdownOnly: false },
  ];
  assert.deepEqual(readRegexJson(regexJson(samples)), samples);
  assert.deepEqual(readRegexJson(regexJson([samples[0]])), [samples[0]]);
  assert.throws(() => readRegexJson(JSON.stringify({ format: "stcm.regex-library", version: 1, library: blank })), /正则对象/);
  assert.equal(globalThis.syntheticMarker, undefined);
});

test("库存、分组、工作区旧版及备份按稳定 ID 恢复", async (t) => {
  const saved = new Map();
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (_key, run) => run() } });
  t.after(() => { delete navigator.locks; });
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const a = createRegexResource(script);
  const b = createRegexResource({ ...script, replaceString: "b" });
  const sample = { id: "sample", name: "示例", input: "text", expected: "", options: defaultTestOptions };
  const folders = [
    { id: "root", name: "一级", parentId: null },
    { id: "third", name: "另一个一级", parentId: null },
    { id: "child", name: "二级", parentId: "root" },
  ];
  let library = { ...blank, entries: [{ ...a, samples: [sample] }, b],
    groups: [{ id: "group", name: "同组", scriptIds: [b.id, a.id] }, { id: "other", name: "复用", scriptIds: [a.id] }] };
  for (const folder of folders) library = addFolder(library, folder);
  library = moveFolder(library, "third", null, "root");
  library = moveEntries(library, new Set([b.id]), "child", null);
  assert.deepEqual([...indexWorldBook(library).walk(null)].map(({ folder }) => folder.id), ["third", "root", "child"]);
  assert.equal(moveFolder(library, "root", "child"), library);
  assert.deepEqual(library.entries.map(({ id }) => id), [a.id, b.id]);
  assert.deepEqual(orderedRegexResources(library, library.groups[0].scriptIds).map(({ id }) => id), [b.id, a.id]);
  assert.deepEqual(reorderIds(library.groups[0].scriptIds, a.id, -1), [a.id, b.id]);
  assert.deepEqual(normalizeRegexLibrary(undefined), blank);
  assert.deepEqual(JSON.parse(regexLibraryBackup(readRegexLibraryBackup(regexLibraryBackup(library)))),
    JSON.parse(regexLibraryBackup(library)));
  assert.deepEqual(mergeRegexLibrary({ ...library, entries: [...library.entries].reverse() }, library).entries.map(({ id }) => id),
    [a.id, b.id]);
  await loadWorkspace();
  await updateWorkspace({ character: { name: "旧版" }, regexLibrary: library });
  const restarted = await import("./tmp-regex-workspace.mjs?restart");
  const restored = await restarted.loadWorkspace();
  assert.equal(restored.character.name, "旧版");
  assert.deepEqual(normalizeRegexLibrary(restored.regexLibrary).entries[0].samples, [sample]);
  assert.deepEqual(removeRegexResources(library, new Set([a.id])).groups.map(({ scriptIds }) => scriptIds), [[b.id], []]);
});

test("执行捕获、宏、裁剪、空匹配和语法错误", () => {
  const execution = testRegex({ ...script, replaceString: "{{match}}:$<key>:$2:$9" }, " XX! / X", defaultTestOptions);
  assert.equal(execution.output, "XX!:XX:!: /X:X::");
  assert.deepEqual(execution.matches.map(({ start, end, captures, named }) => [start, end, captures, named]),
    [[0, 4, [" XX", "!"], { key: " XX" }], [6, 8, [" X", null], { key: " X" }]]);
  assert.equal(testRegex({ ...script, findRegex: "X+", replaceString: "ok" }, "XX XX", defaultTestOptions).output, "ok XX");
  const empty = testRegex({ ...script, findRegex: "/(?:)/gu", replaceString: "_" }, "😀", defaultTestOptions);
  assert.deepEqual(empty.matches.map(({ start, end }) => [start, end]), [[0, 0], [2, 2]]);
  assert.equal(empty.output, "_😀_");
  const macros = { ...defaultTestOptions, macros: { target: "a.b", trim: ".", out: "OK" } };
  const macroScript = { ...script, findRegex: "/{{target}}/g", replaceString: "$0-{{out}}-{{unknown}}", trimStrings: ["{{trim}}"] };
  assert.equal(testRegex({ ...macroScript, substituteRegex: 2 }, "a.b axb", macros).output, "ab-OK-{{unknown}} axb");
  assert.equal(testRegex({ ...macroScript, substituteRegex: 1 }, "a.b axb", macros).matches.length, 2);
  assert.deepEqual(testRegex({ ...macroScript, substituteRegex: 2 }, "a.b", macros).unresolvedMacros, ["unknown"]);
  assert.equal(compileRegex("/a\\/b/gi").test("A/B"), true);
  assert.throws(() => compileRegex("/x/gg"), /flags/);
  assert.throws(() => compileRegex("["));
  assert.throws(() => testRegex({ ...script, minDepth: 3, maxDepth: 1 }, "", defaultTestOptions), /作用深度/);
});

test("模拟作用对象、消息编辑、深度和四种显示层组合", () => {
  const input = " X!";
  for (const markdownOnly of [false, true]) {
    for (const promptOnly of [false, true]) {
      const configured = { ...script, markdownOnly, promptOnly, minDepth: 0, maxDepth: 2 };
      for (const [stage, runs] of [["message", !markdownOnly && !promptOnly], ["display", markdownOnly], ["prompt", promptOnly]]) {
        const options = { ...defaultTestOptions, stage, depth: 2 };
        assert.equal(testRegex(configured, input, options).matches.length, runs ? 1 : 0);
      }
    }
  }
  const options = { ...defaultTestOptions, stage: "display", depth: 2 };
  const configured = { ...script, minDepth: 1, maxDepth: 2 };
  assert.equal(testRegex(configured, input, options).matches.length, 1);
  assert.match(testRegex(configured, input, { ...options, depth: 3 }).skipped, /深度/);
  assert.match(testRegex(configured, input, { ...options, placement: 3 }).skipped, /作用对象/);
  assert.match(testRegex(configured, input, { ...options, isEdit: true }).skipped, /编辑/);
  assert.equal(testRegex({ ...configured, runOnEdit: true }, input, { ...options, isEdit: true }).matches.length, 1);
  assert.match(testRegex({ ...configured, disabled: true }, input, options).skipped, /禁用/);
  assert.equal(testRegex({ ...configured, minDepth: -9, maxDepth: -1 }, input, { ...options, depth: 42 }).matches.length, 1);
});

test("来源去重、跨卡共享、独立副本、旧卡补提取及失效回退", () => {
  const source = originalCard();
  const existing = createRegexResource(script);
  const extracted = prepareEditableCharacterRegex(source, { ...blank, entries: [existing] });
  assert.equal(extracted.count, 1);
  const [{ id }] = extracted.card.regexAssociations;
  assert.notEqual(existing.id, id);
  assert.equal(prepareEditableCharacterRegex(extracted.card, extracted.library).count, 0);
  const copy = copyRegexResource(extracted.library.entries[1]);
  const library = updateRegexResource({ ...extracted.library, entries: [...extracted.library.entries, copy] }, id,
    { replaceString: "编辑版", scriptName: "同名" });
  const second = { ...originalCard(), extensions: {}, regexIds: [id, copy.id] };
  const merge = packageCharacterRegex(extracted.card, library, { mode: "merge", associations: [scriptRef(id), scriptRef(id), scriptRef(existing.id)] });
  assert.deepEqual(merge.value.map(({ replaceString }) => replaceString), ["编辑版", script.replaceString]);
  assert.equal(new Set(merge.value.map(({ id: scriptId }) => scriptId)).size, 2);
  assert.deepEqual(packageCharacterRegex(second, library).value.map(({ replaceString }) => replaceString),
    ["编辑版", script.replaceString]);
  const duplicateCard = { ...extracted.card, id: "copy-of-card", embeddedRegexSourceCardId: extracted.card.id };
  assert.deepEqual(packageCharacterRegex(duplicateCard, library).value.map(({ replaceString }) => replaceString), ["编辑版"]);
  assert.equal(packageCharacterRegex(extracted.card, library, { mode: "keep", associations: [scriptRef(id)] }).value[0].replaceString, script.replaceString);
  assert.equal(packageCharacterRegex(extracted.card, library, { mode: "omit", associations: [scriptRef(id)] }).value, undefined);
  assert.deepEqual(packageCharacterRegex({ ...extracted.card, regexAssociations: [] }, library).value, []);
  const deleted = removeRegexResources(library, new Set([id]));
  assert.deepEqual(packageCharacterRegex(extracted.card, deleted).value, [script]);
  const reExtracted = prepareEditableCharacterRegex(extracted.card, deleted);
  assert.equal(reExtracted.count, 1);
  assert.equal(packageCharacterRegex(reExtracted.card, reExtracted.library).value.length, 1);
});

test("原内嵌顺序、未知条目与卡内重排序保留", () => {
  const source = originalCard();
  source.extensions.regex_scripts = [script, { opaque: true }, { ...script, id: "b", scriptName: "末条" }];
  const { card, library } = prepareEditableCharacterRegex(source, blank);
  assert.deepEqual(packageCharacterRegex(card, library).value, source.extensions.regex_scripts);
  const reordered = { ...card, regexAssociations: [...card.regexAssociations].reverse() };
  assert.deepEqual(packageCharacterRegex(reordered, library).value.filter((item) => item.id).map((item) => item.id), ["b", script.id]);
  assert.deepEqual(packageCharacterRegex(reordered, library, { mode: "replace", associations: reordered.regexAssociations }).value.map(({ id }) => id),
    ["b", script.id]);
});

test("动态组随库更新，逐条共享和独立副本保留各自的关联语义", () => {
  const a = createRegexResource(script);
  const b = createRegexResource(script);
  const c = createRegexResource({ ...script, scriptName: "新成员" });
  const copy = copyRegexResource(a);
  const first = { id: "group-a", name: "组甲", scriptIds: [a.id] };
  const second = { id: "group-b", name: "组乙", scriptIds: [a.id, b.id] };
  const library = { ...blank, entries: [a, b, c, copy], groups: [first, second] };
  const base = { ...originalCard(), extensions: {} };
  const dynamic = { ...base, regexAssociations: [groupRef(first.id)] };
  const shared = { ...base, id: "shared", regexAssociations: first.scriptIds.map(scriptRef) };
  const independent = { ...base, id: "independent", regexAssociations: [{ ...scriptRef(copy.id), copied: true }] };
  const mixed = {
    ...base, id: "mixed", regexAssociations: [
      groupRef(first.id), scriptRef(b.id), groupRef(second.id), scriptRef(a.id),
    ],
  };
  const cards = [dynamic, shared, independent, mixed];
  assert.deepEqual(cardsReferencingRegexGroups(cards, new Set([first.id])), [dynamic, mixed]);
  const ids = (card, lib) => packageCharacterRegex(card, lib).rows.map(({ resourceId }) => resourceId);
  assert.deepEqual(ids(mixed, library), [a.id, b.id]); // Identical names and script contents still represent two resources.
  const format = { container: "json", version: "v2" };
  const previousOutput = prepareCharacterExport(dynamic, [], "keep", format, undefined, packageCharacterRegex(dynamic, library));

  let updated = { ...library, groups: [{ ...first, name: "新组名", scriptIds: [a.id, c.id] }, second] };
  assert.deepEqual(ids(dynamic, updated), [a.id, c.id]);
  assert.deepEqual(ids(mixed, updated), [a.id, c.id, b.id]);
  assert.deepEqual(ids(shared, updated), [a.id]);
  updated = { ...updated, groups: [{ ...updated.groups[0], scriptIds: [c.id, a.id] }, second] };
  assert.deepEqual(ids(dynamic, updated), [c.id, a.id]);
  assert.deepEqual(ids(mixed, updated), [c.id, a.id, b.id]);
  const scriptFirst = { ...mixed, regexAssociations: [scriptRef(a.id), ...mixed.regexAssociations.slice(0, -1)] };
  assert.deepEqual(ids(scriptFirst, updated), [a.id, c.id, b.id]);

  updated = updateRegexResource(updated, a.id, { scriptName: "已更名", replaceString: "新正文", disabled: true });
  const edited = packageCharacterRegex(dynamic, updated);
  assert.equal(edited.rows[1].name, "已更名");
  assert.equal(edited.rows[1].disabled, true);
  assert.equal(edited.value[1].replaceString, "新正文");
  assert.equal(packageCharacterRegex(shared, updated).value[0].replaceString, "新正文");
  assert.equal(packageCharacterRegex(independent, updated).value[0].replaceString, script.replaceString);
  updated = updateRegexResource(updated, copy.id, { replaceString: "副本正文" });
  assert.equal(packageCharacterRegex(shared, updated).value[0].replaceString, "新正文");
  assert.deepEqual(JSON.parse(previousOutput.json).data.extensions.regex_scripts, [script]);

  updated = { ...updated, groups: [{ ...updated.groups[0], scriptIds: [c.id] }, second] };
  assert.deepEqual(ids(dynamic, updated), [c.id]);
  assert.deepEqual(ids(mixed, updated), [c.id, b.id, a.id]);
  assert.deepEqual(ids(shared, updated), [a.id]);
  updated = removeRegexResources({ ...updated, groups: [second] }, new Set([b.id]));
  assert.deepEqual([...resolveRegexAssociations(updated, mixed.regexAssociations)], [[b.id, undefined], [a.id, updated.entries[0]]]);
  assert.deepEqual(ids(mixed, updated), [a.id]);
  assert.deepEqual(ids(dynamic, updated), []);
});

test("旧 regexIds 保持逐条顺序，明确空队列与未设置队列分别迁移", () => {
  const a = createRegexResource(script);
  const b = createRegexResource({ ...script, replaceString: "第二条" });
  const library = { ...blank, entries: [a, b], groups: [{ id: b.id, name: "与脚本同 ID", scriptIds: [b.id, a.id] }] };
  const old = { ...originalCard(), extensions: {}, regexIds: [b.id, a.id, b.id, "", null] };
  const normalized = normalizeRegexAssociations(undefined, old.regexIds);
  assert.deepEqual(normalized, [scriptRef(b.id), scriptRef(a.id)]);
  const migrated = { ...old, regexIds: undefined, regexAssociations: normalized };
  assert.deepEqual(cardRegexAssociations(old), normalized);
  assert.deepEqual(packageCharacterRegex(old, library), packageCharacterRegex(migrated, library));
  assert.deepEqual(packageCharacterRegex(migrated, library).rows.map(({ resourceId }) => resourceId), [b.id, a.id]);
  assert.deepEqual(normalizeRegexAssociations([groupRef(b.id), scriptRef(b.id), { kind: "bad", id: a.id }], old.regexIds),
    [groupRef(b.id), scriptRef(b.id)]);
  assert.equal(normalizeRegexAssociations(undefined, undefined), undefined);
  assert.deepEqual(normalizeRegexAssociations([], old.regexIds), []);
  assert.equal(defaultRegexPackaging(originalCard()).mode, "keep");
  assert.equal(defaultRegexPackaging({ ...originalCard(), regexIds: [] }).mode, "associated");
});

test("五种卡文件、原封面和同一套正则封装，包含未知扩展与世界书", async () => {
  const { card, library } = prepareEditableCharacterRegex(originalCard(), blank);
  const sourceId = card.embeddedRegexIds[0];
  const group = { id: "export-group", name: "封装组", scriptIds: [sourceId] };
  card.regexAssociations = [groupRef(group.id), scriptRef(sourceId)];
  const updated = updateRegexResource({ ...library, groups: [group] }, sourceId, { replaceString: "<b>合成</b>" });
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOob2j8DwAFggKAYNFd7wAAAABJRU5ErkJggg==", "base64"));
  for (const [container, version] of [["json", "v2"], ["json", "v3"], ["png", "v2"], ["png", "v3"], ["png", "dual"]]) {
    const format = { container, version };
    const baseline = JSON.parse(prepareCharacterExport(card, [], "keep", format).json);
    const file = prepareCharacterExport(card, [], "keep", format, undefined, packageCharacterRegex(card, updated));
    const documents = container === "png" ? Object.values(file.payloads) : [file.json];
    for (const json of documents) {
      const value = JSON.parse(json);
      assert.deepEqual(value.data.extensions.regex_scripts, [{ ...script, replaceString: "<b>合成</b>" }]);
      assert.deepEqual(value.data.extensions.otherExtension, { x: true });
      assert.deepEqual(value.data.character_book, baseline.data.character_book);
      for (const internal of ["regexIds", "regexAssociations", "embeddedRegexIds", "samples", "folderId", "apiProfiles", "chatSessions", "workspaces"]) {
        assert.equal(Object.hasOwn(value.data, internal), false);
        assert.equal(Object.hasOwn(value.data.extensions.regex_scripts[0], internal), false);
      }
    }
    if (container === "png") {
      const bytes = await renderCharacterPng(card.name, file.payloads, { png, original: true });
      const reparsed = parseCharacterCard(readPngCard(bytes).json);
      assert.equal(reparsed.extensions.regex_scripts[0].replaceString, "<b>合成</b>");
      const imported = prepareEditableCharacterRegex(reparsed, blank);
      assert.equal(imported.count, 1);
    }
  }
  const jsonFormats = [{ container: "json", version: "v2" }, { container: "json", version: "v3" }];
  const packaged = packageCharacterRegex(card, updated);
  const files = characterBatchFiles(card, [], { mode: "keep", ids: new Set() }, jsonFormats, packaged);
  for (const [index, format] of jsonFormats.entries()) {
    const single = prepareCharacterExport(card, [], "keep", format, undefined, packaged);
    assert.equal((await files[index].contents()).data, single.json);
  }
  const omitted = prepareCharacterExport(card, [], "keep", { container: "json", version: "v2" }, undefined,
    packageCharacterRegex(card, updated, { mode: "omit", associations: [] }));
  assert.equal(JSON.parse(omitted.json).data.extensions.regex_scripts, undefined);
  assert.deepEqual(card.extensions.regex_scripts, [script]);
});

test("独立脚本批量同名及既有文件保护", async () => {
  const written = new Map([["regex-合成脚本.json", "existing"]]);
  const entries = [createRegexResource(script), createRegexResource(script), createRegexResource(script)];
  const result = await writeBatchFiles(regexBatchFiles(entries), {
    exists: async (name) => written.has(name),
    writeNew: async (name, contents) => { assert.equal(written.has(name), false); written.set(name, contents); },
  });
  assert.deepEqual(result.map(({ status }) => status), ["skipped", "success", "success"]);
  assert.equal(written.get("regex-合成脚本.json"), "existing");
  assert.deepEqual(readRegexJson(written.get("regex-合成脚本 (2).json")), [script]);
});
