import assert from "node:assert/strict";
import test from "node:test";
import { planRegexOperations, regexPlanImpact, copyPlanScripts, sampleResult } from "./tmp-workbench-regexAiOperations.mjs";
import { resolveWorkbenchTargets, runWorkbench } from "./tmp-workbench-workbenchEngine.mjs";
import { readWorkbench, readTemplateBackup, templateBackup, newTemplate } from "./tmp-workbench-workbenchData.mjs";
import { testRegex } from "./tmp-workbench-regexTestEngine.mjs";
import { packageCharacterRegex } from "./tmp-workbench-characterRegex.mjs";

const fields = (scriptName, findRegex, replaceString, changes = {}) => ({
  scriptName, findRegex, replaceString, disabled: false, trimStrings: [], placement: [2],
  markdownOnly: false, promptOnly: false, runOnEdit: false, substituteRegex: 0, minDepth: null, maxDepth: null, ...changes,
});
const resource = (id, script) => ({ id, script: { id: id + "-export", ...script }, folderId: null, samples: [] });
const library = (entries = [], groups = []) => ({ entries, groups, folders: [] });
const any = { id: "", scope: "any" };
const mockRun = (...[script, input, options]) => Promise.resolve(testRegex(script, input, options));
const opts = { stage: "message", placement: 2, depth: 0, isEdit: false, macros: {} };

test("spec-complete creations, temporary references, nested folders, ordering and incremental update", () => {
  const before = library([resource("existing", fields("First", "/x/", "y", { unknown: { value: 2 } }))]);
  const plan = planRegexOperations({ summary: "Fixture", operations: [
    { op: "create_folder", tempId: "parent", name: "Parent" },
    { op: "create_folder", tempId: "child", parentId: { tempId: "parent" }, name: "Child" },
    { op: "create_script", tempId: "one", folderId: { tempId: "child" }, fields: fields("Second", "/y/", "z") },
    { op: "create_script", tempId: "two", fields: fields("Third", "/z/", "done") },
    { op: "create_group", tempId: "batch", name: "Group", scriptIds: ["existing", { tempId: "one" }] },
    { op: "add_group_member", id: { tempId: "batch" }, scriptId: { tempId: "two" } },
    { op: "remove_group_member", id: { tempId: "batch" }, scriptId: "existing" },
    { op: "set_group_members", id: { tempId: "batch" }, scriptIds: [{ tempId: "two" }, { tempId: "one" }, "existing"] },
    { op: "move_script", id: "existing", folderId: { tempId: "parent" } },
    { op: "update_script", id: "existing", fields: { replaceString: "changed" } },
  ] }, before, any);
  assert.equal(plan.invalid, false, JSON.stringify(plan.rows));
  assert.equal(before.entries.length, 1);
  const [first, second, third] = plan.after.entries;
  const [parent, child] = plan.after.folders;
  assert.equal(first.folderId, parent.id);
  assert.equal(second.folderId, child.id);
  assert.equal(child.parentId, parent.id);
  assert.deepEqual(plan.after.groups[0].scriptIds, [third.id, second.id, first.id]);
  assert.deepEqual(first.script, { ...before.entries[0].script, replaceString: "changed" });
  assert.notEqual(second.script.id, second.id);
});

test("guards against invented or cross-module IDs, unknown fields and out-of-scope writes", () => {
  const before = library([resource("actual", fields("Original", "/x/", "d"))]);
  for (const operation of [
    { op: "update_script", id: "invented", fields: { replaceString: "test" } },
    { op: "update_script", id: "actual", fields: { id: "changed" } },
    { op: "update_script", id: "actual", bookId: "foreign", fields: { replaceString: "changed" } },
    { op: "update_script", id: "actual", fields: { findRegex: "/[/" } },
    { op: "update_entry", id: "actual", fields: { content: "changed" } },
    { op: "create_script", fields: { findRegex: "/test/" } },
    { op: "create_script", folderId: "invented", fields: fields("New", "/x/", "y") },
  ]) {
    assert.equal(planRegexOperations({ operations: [operation] }, before, any).invalid, true);
    assert.equal(before.entries[0].script.replaceString, "d");
  }
  assert.equal(planRegexOperations({ operations: [{ op: "update_script", id: "actual", fields: { findRegex: "/b/" } }] },
    before, { id: "actual", scope: "replaceString" }).invalid, true);
});

test("large replacement patches verify real selection or unique anchor, and preserve the find expression", () => {
  const content = "x".repeat(450_000) + "<style>color: red;</style>\nred";
  const before = library([resource("large", fields("Large", "/test/", content))]);
  const patch = { op: "patch_text", id: "large", field: "replaceString", before: "red", after: "blue" };
  assert.equal(planRegexOperations({ operations: [patch] }, before, any).invalid, true);
  const start = content.lastIndexOf("red");
  const selection = { resourceId: "large", field: "replaceString", start, end: start + 3, text: "red" };
  const target = { id: "large", scope: "selection", selection };
  const result = planRegexOperations({ operations: [{ ...patch, start }] }, before, target);
  assert.equal(result.invalid, false);
  assert.equal(result.after.entries[0].script.findRegex, "/test/");
  assert.equal(result.after.entries[0].script.replaceString, content.slice(0, start) + "blue");
  assert.equal(planRegexOperations({ operations: [patch] }, before, { ...target, selection: { ...selection, start: 30 } }).invalid, true);
  assert.equal(planRegexOperations({ operations: [{ ...patch, before: "color: red;" }] }, before, any).invalid, false);
});

test("shared modifications surface direct and dynamic card references, and copies retain originals", () => {
  const before = library([resource("live", fields("Live", "/x/", "y"))], [{ id: "grp", name: "Group", scriptIds: ["live"] }]);
  const plan = planRegexOperations({ operations: [{ op: "update_script", id: "live", fields: { replaceString: "changed" } }] }, before, any);
  const cards = [
    { id: "direct", name: "Direct", extensions: {}, regexAssociations: [{ kind: "script", id: "live" }] },
    { id: "dynamic", name: "Dynamic", extensions: {}, regexAssociations: [{ kind: "group", id: "grp" }] },
  ];
  assert.equal(regexPlanImpact(plan, cards).cards.length, 2);
  assert.equal(regexPlanImpact(plan, cards).groups.length, 1);
  const copy = copyPlanScripts(plan);
  assert.equal(copy.after.entries[0], before.entries[0]);
  assert.equal(copy.after.entries[1].script.replaceString, "changed");
  assert.equal(copy.changed.has(copy.after.entries[1].id), true);
  assert.equal(regexPlanImpact(copy, cards).cards.length, 0);
});

test("ordered group/card execution matches card packaging and independent variants share raw input", async () => {
  const a = resource("a", fields("A", "raw", "middle"));
  const b = resource("b", fields("B", "middle", "done"));
  const lib = library([b, a], [{ id: "grp", name: "Group", scriptIds: ["a", "b"] }]);
  const card = { id: "card", name: "Card", regexAssociations: [{ kind: "group", id: "grp" }, { kind: "script", id: "b" }], extensions: {} };
  const routes = [[{ kind: "card", id: card.id }], [{ kind: "script", id: "b" }], [{ kind: "script", id: "a" }]];
  const resolved = routes.map((targets) => resolveWorkbenchTargets(lib, [card], targets));
  assert.deepEqual(resolved[0].map(({ name }) => name), packageCharacterRegex(card, lib).rows.map(({ name }) => name));
  const reports = await Promise.all(resolved.map((selected) => runWorkbench(selected, "raw", opts, mockRun, 1500)));
  assert.deepEqual(reports.map(({ source }) => source), ["done", "raw", "middle"]);
  assert.equal(reports[0].steps[1].input, "middle");
  assert.equal(reports[1].steps[0].input, "raw");
});

test("separate display/prompt passes honor stage, flags, source, depth and edit preconditions", async () => {
  const scripts = [
    resource("regular", fields("Base", "^raw$", "base")),
    resource("visible", fields("Visible", "^base$", "visible", { markdownOnly: true, maxDepth: 0 })),
    resource("prompt", fields("Prompt", "^base$", "prompt", { promptOnly: true })),
    resource("both", fields("Both", "visible|prompt", "$0+", { markdownOnly: true, promptOnly: true })),
    resource("off", fields("Off", "/[/", "never", { disabled: true })),
  ];
  const resolved = resolveWorkbenchTargets(library(scripts), [], scripts.map(({ id }) => ({ kind: "script", id })));
  const value = await runWorkbench(resolved, "raw", opts, mockRun, 1500);
  assert.deepEqual([value.source, value.player, value.ai], ["base", "visible+", "prompt+"]);
  assert.ok(value.steps.some(({ result }) => result?.skipped?.includes("禁用")));
  assert.equal((await runWorkbench(resolved, "raw", { ...opts, depth: 1 }, mockRun, 1500)).player, "base");
  assert.equal((await runWorkbench(resolved, "raw", { ...opts, isEdit: true }, mockRun, 1500)).source, "raw");
  assert.equal((await runWorkbench(resolved, "raw", { ...opts, placement: 1 }, mockRun, 1500)).source, "raw");
});

test("template backup copies original text, tags and config while working state keeps a separate edit", () => {
  const input = "第一行\r\n" + "x".repeat(420_000);
  const template = { ...newTemplate(input, opts), name: "原文", category: "合成" };
  const state = readWorkbench({ input: "temporary", templateId: template.id, mode: "compare", width: 390,
    preview: "player", scenarios: [{ id: "s", name: "Plan", targets: [{ kind: "group", id: "grp" }] }] });
  const restored = readTemplateBackup(templateBackup([template], state));
  assert.deepEqual(restored, { templates: [template], state });
  assert.equal(readWorkbench(undefined).mode, "single");
  assert.throws(() => readTemplateBackup(JSON.stringify({ format: "stcm.regex-templates", version: 1, templates: [{}] })));
});

test("workbench purposes restore without changing old test options or protocol selections", () => {
  assert.equal(readWorkbench(undefined).purpose, "test");
  assert.equal(readWorkbench({ preview: "player" }).purpose, "preview");
  assert.equal(readWorkbench({ protocolId: "status", preview: "player" }).purpose, "protocol");
  const state = readWorkbench({ purpose: "test", protocolId: "status", protocolAliases: true,
    options: { stage: "prompt", placement: 1, depth: 4, isEdit: true, macros: { user: "fixture" } } });
  assert.equal(state.purpose, "test");
  assert.equal(state.protocolId, "status");
  assert.equal(state.protocolAliases, true);
  assert.equal(state.options.depth, 4);
  assert.equal(state.options.isEdit, true);
  assert.deepEqual(readWorkbench(state), state);
});

test("AI sample assertions only pass on actual execution, preserve negative cases and named groups", async () => {
  const before = library([resource("named", fields("Name", "/^hello (?<name>.+)$/", "$<name>"))]);
  const data = { samples: [
    { scriptId: "named", name: "Positive", input: "hello A", expected: "A", expectedMatches: 1, expectedNamed: [{ name: "A" }] },
    { scriptId: "named", name: "Negative", input: "bye A", expected: "bye A", expectedMatches: 0 },
    { scriptId: "named", name: "False expectation", input: "hello B", expected: "A", expectedMatches: 1 },
  ] };
  const plan = planRegexOperations(data, before, any);
  assert.equal(plan.invalid, false);
  const results = await Promise.all(plan.tests.map(async ({ sample }) =>
    sampleResult(sample, await mockRun(before.entries[0].script, sample.input, sample.options))));
  assert.deepEqual(results.map((result) => result === "通过"), [true, true, false]);
  assert.deepEqual(before.entries[0].samples, []);
});
