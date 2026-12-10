import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureProtocol, fixtureBook, fixtureCard, fixtureEntry, fixtureScript, createStatusPlan, statusFields } from "./protocol-fixtures";
import { checkProtocolCaptures, checkProtocolOutput, compileProtocol, protocolInstructions, protocolSample } from "../src/features/protocol/protocolFormat";
import { diagnoseProtocolRun } from "../src/features/protocol/protocolTest";
import { planProtocolOperations, resourceKey, sameProtocolWorkspace, type ProtocolWorkspace } from "../src/features/protocol/protocolPlan";
import { impactSummary, impacts, protocolContractChanged } from "../src/features/protocol/protocolRelations";
import { normalizeRegexLibrary, defaultTestOptions } from "../src/features/regex/regexData";
import { resolveWorkbenchTargets, runWorkbench } from "../src/features/regex/workbenchEngine";
import { testRegex } from "../src/features/regex/regexTestEngine";
import { packageCharacterRegex } from "../src/features/regex/characterRegex";
import { normalizeWorldBook, readWorldBookBackup, worldBookBackupText } from "../src/features/worldbook/worldbookData";
import { worldBookToJsonText } from "../src/sillytavern/worldbook";
import { prepareCharacterExport } from "../src/sillytavern/characterExport";
import { regexJson } from "../src/sillytavern/regex";

const base: ProtocolWorkspace = {
  protocols: [], books: [fixtureBook], library: { entries: [fixtureScript], folders: [], groups: [] }, cards: [fixtureCard], links: [],
};
const authorized = new Set([
  resourceKey("entry", fixtureBook.id, fixtureEntry.id),
  resourceKey("card", fixtureCard.id),
]);

for (const format of ["tags", "labels"] as const) test(format + " canonical output, aliases and malformed blocks", () => {
  const protocol = fixtureProtocol(format);
  const { findRegex, binding } = compileProtocol(protocol, true);
  const script = { ...fixtureScript.script, findRegex, replaceString: "$3" };
  const normal = protocolSample(protocol, "normal");
  const alias = protocolSample(protocol, "alias");
  const story = "正文的等级：7 不是状态栏。";
  for (const sample of [normal, alias, alias.replace(/\n/g, "\r\n")]) {
    const input = story + "\r\n" + sample + "\r\n" + story;
    const result = testRegex(script, input, defaultTestOptions);
    assert.deepEqual(result.matches[0]?.captures, ["742年4月12日", "帝国旧都", "7", "巡逻 &amp; 待命"]);
    assert.deepEqual(checkProtocolCaptures(protocol, input, result.matches, binding, true), []);
    assert.ok(result.output.startsWith(story + "\r\n7"));
  }
  assert.equal(testRegex({ ...script, findRegex: compileProtocol(protocol).findRegex }, alias, defaultTestOptions).matches.length, 0);
  assert.equal(testRegex(script, normal + "\n" + alias, defaultTestOptions).matches.length, 2);
  assert.equal(testRegex(script, story + " <status>正文</status>", defaultTestOptions).matches.length, 0);
  for (const kind of ["missing", "malformed"] as const) {
    const input = protocolSample(protocol, kind);
    assert.ok(checkProtocolOutput(protocol, input, true).issues.length);
    assert.equal(testRegex(script, input, defaultTestOptions).matches.length, 0);
  }
  assert.ok(checkProtocolOutput(protocol, normal.replace("7" + (format === "tags" ? "</等级>" : "\n"), "70" + (format === "tags" ? "</等级>" : "\n")))
    .issues.some((item) => item.includes("最大值")));
  const oldOutput = format === "tags" ? alias.replace("</序列>", "</等级>") : alias.replace("序列：7", "序列：7\n等级：7");
  assert.ok(checkProtocolOutput(protocol, oldOutput, true).issues.length);
  assert.equal(testRegex(script, oldOutput, defaultTestOptions).matches.length, 0);
});

test("typed fields, regex metacharacters in labels and optional positions", () => {
  const protocol = fixtureProtocol();
  protocol.fields[0] = { ...protocol.fields[0], required: false, outputName: "时[间].?" };
  protocol.fields[3] = { ...protocol.fields[3], type: "boolean", example: "true" };
  const compiled = compileProtocol(protocol);
  const script = { ...fixtureScript.script, findRegex: compiled.findRegex };
  const input = protocolSample(protocol, "normal").split("\n").filter((line) => !line.startsWith("时")).join("\n");
  const result = testRegex(script, input, defaultTestOptions);
  assert.deepEqual(result.matches[0].captures, [null, "帝国旧都", "7", "true"]);
  assert.deepEqual(checkProtocolCaptures(protocol, input, result.matches, compiled.binding), []);
  const spaced = protocolSample(protocol, "normal");
  assert.equal(testRegex(script, spaced, defaultTestOptions).matches.length, 1);
  assert.match(checkProtocolOutput(protocol, input.replace("true", "yes")).issues.join("\n"), /true 或 false/);
  assert.match(protocolInstructions(protocol), /不要编造/);
});

test("all resource kinds can be staged and previewed without mutating existing data", () => {
  const plan = planProtocolOperations(createStatusPlan(), base, authorized);
  assert.deepEqual(plan.errors, []);
  assert.equal(base.protocols.length, 0);
  assert.equal(base.books[0].entries[0].content, fixtureEntry.content);
  assert.deepEqual(new Set(plan.rows.map(({ kind }) => kind)), new Set(["protocol", "entry", "script", "group", "card"]));
  const contentDiff = plan.rows.find(({ kind }) => kind === "entry")?.changes.find(({ path }) => path === "content");
  assert.equal(contentDiff?.before, fixtureEntry.content);
  assert.equal(contentDiff?.after, "保留开场。\n按等级输出；未知时不编造。\n保留结尾。");
  const protocol = plan.after.protocols[0];
  const script = plan.after.library.entries[1];
  const card = plan.after.cards[0];
  const group = plan.after.library.groups[0];
  assert.equal(protocol.fields.length, 4);
  assert.equal(script.protocolBindings?.[0].captures[2].fieldId, protocol.fields[2].id);
  assert.equal(plan.after.books[0].entries[0].outputProtocolIds?.[0], protocol.id);
  assert.equal(card.rpResources?.worldBookIds[0], fixtureBook.id);
  assert.equal(card.rpResources?.regex[0].id, group.id);
  assert.deepEqual(group.scriptIds, [script.id]);
  assert.equal(card.regexAssociations, undefined);
  assert.equal(plan.after.links, base.links);
  const savedBook = readWorldBookBackup(worldBookBackupText(plan.after.books[0]));
  assert.equal(savedBook.entries[0].outputProtocolIds?.[0], protocol.id);
  assert.equal(normalizeWorldBook(plan.after.books[0]).entries[0].id, fixtureEntry.id);
  assert.equal(normalizeRegexLibrary(plan.after.library).groups[0].outputProtocolIds?.[0], protocol.id);

  const standardBook = worldBookToJsonText(plan.after.books[0]);
  assert.match(standardBook, /按等级输出/);
  assert.ok(!standardBook.includes("outputProtocolIds") && !standardBook.includes(protocol.id));
  assert.ok(!regexJson([script.script]).includes("protocolBindings"));
  for (const version of ["v2", "v3"] as const) {
    const exported = prepareCharacterExport(card, [], "keep", { container: "json", version }, undefined,
      packageCharacterRegex(card, plan.after.library));
    assert.ok(!exported.json.includes("rpResources") && !exported.json.includes(protocol.id));
    assert.ok(!exported.json.includes("character_book") && !exported.json.includes("regex_scripts"));
  }
});

test("stable field identity, impact includes shared cards and removal only marks references stale", () => {
  const done = planProtocolOperations(createStatusPlan(), base, authorized).after;
  const protocol = done.protocols[0];
  const field = protocol.fields[2];
  const group = done.library.groups[0];
  const second = { ...fixtureCard, id: "second", name: "共享角色", regexAssociations: [{ kind: "group" as const, id: group.id }] };
  const workspace = { ...done, cards: [...done.cards, second] };
  const display = planProtocolOperations({ operations: [{ op: "update_field", id: protocol.id, fieldId: field.id,
    fields: { displayName: "等级显示" } }] }, workspace);
  assert.deepEqual(display.errors, []);
  const updated = display.after.protocols[0];
  assert.equal(updated.fields[2].id, field.id);
  assert.equal(updated.revision, protocol.revision + 1);
  assert.equal(protocolContractChanged(protocol, updated), false);
  assert.equal(display.after.library, workspace.library);
  const removal = planProtocolOperations({ operations: [{ op: "remove_field", id: protocol.id, fieldId: field.id }] }, workspace);
  assert.deepEqual(removal.errors, []);
  assert.equal(removal.destructive, true);
  const summary = impactSummary(impacts(workspace, removal.rows)).join("\n");
  for (const name of ["档案世界", "档案美化", "档案组", "档案员", "共享角色"]) assert.ok(summary.includes(name), name);
  assert.equal(removal.after.library.entries[1].protocolBindings?.[0].captures[2].fieldId, field.id);
  assert.ok(checkProtocolCaptures(removal.after.protocols[0], "", [], removal.after.library.entries[1].protocolBindings![0])
    .some((item) => item.includes("失效字段")));
});

test("failed, unapproved and stale operations leave the original snapshot intact", () => {
  const request = createStatusPlan();
  for (const response of [
    { ...request, operations: [...request.operations, { op: "patch_entry", bookId: fixtureBook.id, id: fixtureEntry.id,
      before: "失效锚点", after: "覆盖" }] },
    { ...request, operations: [...request.operations, { op: "update_entry", bookId: fixtureBook.id, id: fixtureEntry.id,
      fields: { content: "覆盖整条正文" } }] },
    { operations: [{ op: "create_protocol", tempId: "a", fields: { id: "试图伪造稳定 ID" } }] },
    { operations: [{ op: "create_protocol", tempId: "a", fields: { name: "错误 aliases" } },
      { op: "add_field", id: { tempId: "a" }, fields: { ...statusFields[0], aliases: ["时间"] } }] },
  ]) {
    const plan = planProtocolOperations(response, base, authorized);
    assert.ok(plan.errors.length);
    assert.equal(plan.after, base);
    assert.deepEqual(plan.rows, []);
  }
  const unapproved = planProtocolOperations(request, base, new Set());
  assert.match(unapproved.errors[0], /未选/);
  assert.equal(unapproved.after, base);
  const valid = planProtocolOperations(request, base, authorized);
  assert.ok(sameProtocolWorkspace(base, valid.before));
  assert.equal(sameProtocolWorkspace({ ...base, books: [...base.books] }, valid.before), false);
});

test("invalid operation discriminators report the item, wrong keys and supported operations without applying a batch", () => {
  const cases: { operation: unknown; matches: RegExp[] }[] = [
    { operation: {}, matches: [/操作 2 缺少操作类型字段「op」/] },
    { operation: { type: "create_book", name: "错误字段" }, matches: [/缺少.*「op」/, /包含 「type」.*字段名/] },
    { operation: { action: "create_book" }, matches: [/缺少.*「op」/, /包含 「action」.*字段名/] },
    { operation: { type: "create_book", action: "create_book" }, matches: [/「type」、「action」/] },
    { operation: { op: "createBook", action: "create_book" },
      matches: [/实际收到 "createBook"/, /支持的操作：.*create_book.*card_rp/, /「action」.*字段名/] },
    { operation: { op: null }, matches: [/实际收到 null/, /支持的操作：/] },
    { operation: { op: { toString: 4 } }, matches: [/实际收到 \{"toString":4\}/, /支持的操作：/] },
    { operation: { op: "constructor" }, matches: [/实际收到 "constructor"/, /支持的操作：/] },
    { operation: { op: "create_book", type: "create_book", name: "仍然非法" }, matches: [/操作 2 包含不支持的操作字段/, /「type」.*字段名/] },
    { operation: "create_book", matches: [/操作 2 需要 JSON 对象/] },
  ];
  for (const { operation, matches } of cases) {
    const response = { operations: [{ op: "create_book", name: "暂存资源" }, operation] };
    const before = JSON.stringify(response);
    const plan = planProtocolOperations(response, base, authorized);
    assert.equal(plan.errors.length, 1);
    for (const expected of matches) assert.match(plan.errors[0], expected);
    assert.equal(plan.after, base);
    assert.deepEqual(plan.rows, []);
    assert.equal(JSON.stringify(response), before);
  }
});

test("workbench verifies actual captures and keeps normal and negative expectations independent", async () => {
  const { protocols: [protocol], library, cards } = planProtocolOperations(createStatusPlan(), base, authorized).after;
  const scripts = resolveWorkbenchTargets(library, cards, [{ kind: "group", id: library.groups[0].id },
    { kind: "script", id: library.entries[1].id }]);
  assert.equal(scripts.length, 1);
  const options = { ...defaultTestOptions, stage: "display" as const };
  for (const kind of ["normal", "alias", "missing", "malformed"] as const) {
    const negative = kind === "missing" || kind === "malformed";
    const input = protocolSample(protocol, kind);
    const run = await runWorkbench(scripts, input, options, async (...args) => testRegex(args[0], args[1], args[2]), 1500);
    const report = diagnoseProtocolRun(protocol, run, library, kind === "alias", negative ? "invalid" : "valid");
    assert.match(report.verdict, /^通过/, JSON.stringify(report));
    assert.equal(run.ai, input);
    if (!negative) assert.match(run.player, /等级 7/);
    if (negative) assert.match(diagnoseProtocolRun(protocol, run, library, false, "valid").verdict, /^未通过/);
  }
});
