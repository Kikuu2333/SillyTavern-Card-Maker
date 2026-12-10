import assert from "node:assert/strict";
import { test } from "node:test";
import { authoringResourceNodes } from "../src/features/chat/authoringResourceTree";
import { emptyResourceScope, grantResources, pruneResourceScope } from "../src/features/chat/resourceScope";
import { indexResourceTree, treeDescendantKeys } from "../src/components/resourceTreeData";
import { exportPresetWithRegex, getPresetEmbeddedRegex, packagePresetRegex, prepareEditablePresetRegex } from "../src/features/preset/presetRegex";
import { planProtocolOperations, resourceKey, sameProtocolWorkspace, type ProtocolWorkspace } from "../src/features/protocol/protocolPlan";
import { impacts } from "../src/features/protocol/protocolRelations";
import { planRegexOperations } from "../src/features/regex/regexAiOperations";
import { copyRegexResource, createRegexResource, normalizeRegexLibrary, updateRegexResource } from "../src/features/regex/regexData";
import { testRegex } from "../src/features/regex/regexTestEngine";
import { resolveWorkbenchTargets } from "../src/features/regex/workbenchEngine";
import { composeSimulationMessages, evaluateSimulation, newSimulation, readSimulation, simulationContext, simulationKey } from "../src/features/simulation/simulation";
import { buildPresetJson, parsePreset } from "../src/sillytavern/preset";
import { newRegexScript } from "../src/sillytavern/regex";
import { newEntry, newWorldBook } from "../src/types/worldbook";
import { moveEntries, renameFolder } from "../src/features/worldbook/folders";

const empty = () => ({ entries: [], folders: [], groups: [] });
const source = (id: string, name: string, disabled = false) => ({
  ...newRegexScript(), id, scriptName: name, disabled, placement: [2], findRegex: "(example)",
  replaceString: "$1!", trimStrings: ["*"], markdownOnly: true, substituteRegex: 2, minDepth: 0, maxDepth: 3,
  futureField: { nested: [id, false] },
});
const originalScripts = [source("first", "第一条", true), source("second", "第二条")];

test("preset extraction and packaging preserve client scope, unknown fields and the latest source slot", () => {
  const settings = { name: "Synthetic", prompts: [
    { identifier: "main", name: "Rules", role: "system", content: "Synthetic only", injection_depth: 4 },
  ], prompt_order: [
    { character_id: 9, order: [{ identifier: "main", enabled: true }] },
    { character_id: 100000, futureMetadata: { x: 1 }, order: [{ identifier: "main", enabled: false, future: 42 }] },
  ], extensions: { regex_scripts: originalScripts, future: { safe: [1, 2] } }, futureTop: [true] };
  const preset = parsePreset(JSON.stringify(settings));
  assert.deepEqual(getPresetEmbeddedRegex(preset), originalScripts);
  assert.deepEqual(JSON.parse(exportPresetWithRegex(preset, empty(), { mode: "keep", associations: [] })).extensions, settings.extensions);
  const extracted = prepareEditablePresetRegex(preset, empty());
  const [first, second] = extracted.library.entries;
  assert.equal(extracted.count, 2);
  assert.equal(first.embeddedFromCardId, undefined);
  assert.equal(first.embeddedFromPresetId, preset.id);
  assert.deepEqual(first.script, originalScripts[0]);
  assert.deepEqual(buildPresetJson(extracted.preset).prompt_order, settings.prompt_order);
  assert.equal(extracted.preset.prompts[0].enabled, false);
  const library = updateRegexResource(extracted.library, second.id, { replaceString: "<b>$1</b>" });
  assert.equal(prepareEditablePresetRegex(extracted.preset, library).count, 0);
  for (const associations of [extracted.preset.regexAssociations!, []]) {
    const merged = JSON.parse(exportPresetWithRegex(extracted.preset, library, { mode: "merge", associations }));
    assert.deepEqual(merged.extensions.future, settings.extensions.future);
    assert.deepEqual(merged.futureTop, settings.futureTop);
    assert.deepEqual(merged.extensions.regex_scripts.map(({ id }: { id: string }) => id), ["first", "second"]);
    assert.equal(merged.extensions.regex_scripts[1].replaceString, "<b>$1</b>");
    assert.deepEqual(merged.extensions.regex_scripts[1].futureField, originalScripts[1].futureField);
  }

  const group = { id: "g", name: "Dynamic", scriptIds: [second.id, first.id] };
  const linkedPreset = { ...extracted.preset, regexAssociations: [{ kind: "group" as const, id: group.id },
    { kind: "script" as const, id: first.id }] };
  const shared = { ...library, groups: [group] };
  const reloaded = normalizeRegexLibrary(JSON.parse(JSON.stringify(shared)));
  assert.deepEqual(packagePresetRegex(linkedPreset, reloaded).rows.map(({ resourceId }) => resourceId), [second.id, first.id]);
  assert.deepEqual(packagePresetRegex(linkedPreset, { ...reloaded, groups: [{ ...group, scriptIds: [first.id, second.id] }] })
    .rows.map(({ resourceId }) => resourceId), [first.id, second.id]);
  assert.deepEqual(resolveWorkbenchTargets(reloaded, [], [{ kind: "preset", id: preset.id }, { kind: "group", id: group.id }],
    [linkedPreset]).map(({ resourceId }) => resourceId), [second.id, first.id]);
  assert.deepEqual(impacts({ protocols: [], books: [], cards: [], library: shared, presets: [linkedPreset], links: [] },
    [{ kind: "script", id: second.id }]).presets, [linkedPreset]);
  const copy = copyRegexResource(first);
  assert.equal(copy.embeddedFromPresetId, undefined);
  assert.equal(copy.embeddedIndex, undefined);
  const removed = { ...library, entries: [second] };
  assert.deepEqual(packagePresetRegex(extracted.preset, removed).rows.map(({ original }) => original), [true, false]);
  assert.equal(prepareEditablePresetRegex(extracted.preset, removed).count, 1);
});

test("cross-module creation uses committed IDs, incremental edits and a distinct authorization result", () => {
  const book = { ...newWorldBook(), name: "Synthetic book", entries: [{ ...newEntry("entry"), name: "Rules", content: "Original" }] };
  const workspace: ProtocolWorkspace = { protocols: [], cards: [], library: empty(), links: [], books: [book] };
  const created = planProtocolOperations({ operations: [
    { op: "create_protocol", tempId: "protocol", fields: { name: "Fields", format: "tags", blockTag: "status" } },
    { op: "create_book", tempId: "book", name: "Created book" },
    { op: "create_entry", tempId: "entry", bookId: { tempId: "book" }, fields: { name: "Markup", content: "before" } },
    { op: "create_script", tempId: "one", fields: Object.fromEntries(Object.entries(source("source", "First")).filter(([key]) => key !== "id" && key !== "futureField")) },
    { op: "create_group", tempId: "group", name: "Group", scriptIds: [{ tempId: "one" }] },
  ] }, workspace, new Set(), true);
  assert.deepEqual(created.errors, []);
  assert.equal(created.createdKeys?.length, 5);
  const script = created.after.library.entries[0];
  assert.ok(created.createdKeys?.includes(resourceKey("script", script.id)));
  assert.ok(!created.createdKeys?.includes(resourceKey("script", "one")));
  const scope = grantResources(emptyResourceScope, created.createdKeys!, true, true);
  assert.equal(scope.editable.length, 5);
  assert.deepEqual(pruneResourceScope(scope, new Set()), emptyResourceScope);
  const response = { operations: [
    { op: "patch_text", id: script.id, field: "replaceString", before: "$1!", after: "$1?" },
    { op: "append_entry", bookId: book.id, id: book.entries[0].id, text: "Rule detail" },
  ] };
  const required = planProtocolOperations(response, created.after, new Set(scope.editable), true);
  const entryKey = resourceKey("entry", book.id, "entry");
  assert.deepEqual(required.errors, []);
  assert.deepEqual(required.authorization?.map(({ key }) => key), [entryKey]);
  assert.equal(required.after, created.after);
  const approved = planProtocolOperations(response, created.after, new Set([...scope.editable, entryKey]), true);
  assert.equal(approved.authorization?.length, 0);
  assert.equal(approved.after.library.entries[0].id, script.id);
  assert.equal(approved.after.library.entries[0].script.replaceString, "$1?");
  assert.deepEqual(approved.after.library.groups, created.after.library.groups);
  assert.equal(sameProtocolWorkspace(created.after, { ...created.after, books: [...created.after.books] }), false);
  for (const bad of [
    { op: "patch_text", id: script.id, field: "replaceString", before: "fabricated", after: "x" },
    { op: "delete_script", id: "unknown" }, { op: "unsupported", id: script.id },
    { op: "update_script", id: script.id, fields: { disabled: "true" } },
  ]) {
    const invalid = planProtocolOperations({ operations: [response.operations[1], bad] }, created.after, new Set(), true);
    assert.ok(invalid.errors.length);
    assert.equal(invalid.authorization?.length, 0);
    assert.equal(invalid.after, created.after);
  }
  const regex = planRegexOperations({ operations: [response.operations[0]] }, created.after.library, { id: "", scope: "any" }, new Set());
  assert.equal(regex.invalid, false);
  assert.equal(regex.authorization?.length, 1);
  assert.equal(regex.after, created.after.library);
});

test("large resource tree follows real folders and keeps identity across paths and group aliases", () => {
  const make = (name: string) => {
    const book = { ...newWorldBook(), name, folders: [
      { id: "a", name: "Lore", parentId: null }, { id: "b", name: "Archive", parentId: "a" },
      { id: "c", name: "Local", parentId: "b" }, { id: "d", name: "Detailed", parentId: "c" },
    ] };
    book.entries = Array.from({ length: 275 }, (_, index) => ({
      ...newEntry("entry-" + index), name: index < 2 ? "Duplicate" : "Rule " + index, folderId: index % 3 === 0 ? null : "d",
    }));
    return book;
  };
  const books = [make("East"), make("West")];
  const scripts = Array.from({ length: 125 }, (_, index) => createRegexResource(source("external-" + index, "Display " + index)));
  const library = { entries: scripts, folders: [], groups: [
    { id: "one", name: "Group 1", scriptIds: [scripts[0].id, scripts[1].id] },
    { id: "two", name: "Group 2", scriptIds: [scripts[0].id] },
  ] };
  const items = [
    ...books.flatMap((book) => [{ kind: "book" as const, key: resourceKey("book", book.id), label: book.name },
      ...book.entries.map(({ id, name }) => ({ kind: "entry" as const, key: resourceKey("entry", book.id, id), label: name }))]),
    ...scripts.map(({ id, script }) => ({ kind: "script" as const, key: resourceKey("script", id), label: script.scriptName })),
    ...library.groups.map(({ id, name }) => ({ kind: "group" as const, key: resourceKey("group", id), label: name })),
  ];
  const tree = indexResourceTree(authoringResourceNodes(items, library, books));
  const duplicates = tree.rows.filter(({ node }) => node.label === "Duplicate");
  assert.equal(duplicates.length, 4);
  assert.equal(new Set(duplicates.map(({ path }) => path)).size, 4);
  const folder = tree.rows.find(({ path }) => path.endsWith("East / Lore / Archive / Local / Detailed"))!;
  assert.equal(treeDescendantKeys(tree, folder.node.id).length, 183);
  const groups = tree.rows.find(({ path }) => path === "正则组")!;
  assert.equal(treeDescendantKeys(tree, groups.node.id).filter((key) => key === resourceKey("script", scripts[0].id)).length, 1);
  const key = resourceKey("entry", books[0].id, "entry-1");
  const moved = moveEntries(renameFolder(books[0], "a", "Renamed"), new Set(["entry-1"]), null);
  assert.equal(indexResourceTree(authoringResourceNodes(items, library, [moved, books[1]])).rows
    .find(({ node }) => node.key === key)?.path, "世界书 / East / 未分类 / Duplicate");
});

test("simulation keeps raw replies and only uses prompt-layer text for future turns", async () => {
  const book = { ...newWorldBook(), name: "Rules", folders: [{ id: "rule-folder", name: "Rules", parentId: null }],
    entries: [
      { ...newEntry("included"), folderId: "rule-folder", content: "Only fictional rules" },
      { ...newEntry("secret"), content: "UNSELECTED_BODY" },
    ] };
  const status = createRegexResource({
    ...source("status", "Status panel"),
    findRegex: "/<status>([\\s\\S]*?)<\\/status>/g", replaceString: "<section class='status'>$1</section>", minDepth: null, maxDepth: null,
  });
  const dm = createRegexResource({
    ...source("dm", "Direct message"), findRegex: "/^DM (text|voice) (.+)$/gm", replaceString: "<b>$1</b><i>$2</i>", minDepth: null, maxDepth: null,
  });
  const hide = createRegexResource({
    ...status.script, scriptName: "Clean history", markdownOnly: false, promptOnly: true, replaceString: "",
  });
  const library = { entries: [status, dm, hide], folders: [], groups: [{ id: "group", name: "Both", scriptIds: [status.id, dm.id, hide.id] }] };
  const thread = newSimulation({ resources: [simulationKey("folder", book.id, "rule-folder"), simulationKey("entry", book.id, "included")],
    queue: [{ kind: "group", id: "group" }, { kind: "script", id: status.id }] });
  const context = simulationContext(thread.selection, [book], [], [], []);
  assert.deepEqual(context.references, [simulationKey("entry", book.id, "included")]);
  assert.ok(!JSON.stringify(context).includes("UNSELECTED_BODY"));
  const scripts = resolveWorkbenchTargets(library, [], thread.selection.queue);
  assert.equal(scripts.length, 3);
  const execute = async (...args: Parameters<typeof testRegex>) => testRegex(...args);
  const inputs = [
    "<status>Time: Dawn\nPlace: Lake\nRank: 2\nStatus: Alert</status>",
    "<status>Rank: 3\nCorruption: 15%\nStill alert</status>\nDM text Ash: Ready\nDM voice Bea: [audio]",
    "<status>Status: Moving</status>\nDM voice Bea: [audio]\nDM text Ash: Here\nDM text Bea: Nice",
  ];
  for (const raw of inputs) {
    const evaluation = await evaluateSimulation(raw, scripts, library, undefined, context.references, execute);
    assert.equal(evaluation.run.input, raw);
    assert.ok(evaluation.run.player.includes("<section class='status'>"));
    assert.ok(!evaluation.run.ai.includes("<status>") && !evaluation.run.ai.includes("<section"));
    assert.equal(evaluation.protocol, undefined);
    const expectedDms = raw.split("\n").filter((line) => line.startsWith("DM ")).length;
    assert.equal(evaluation.run.steps.find(({ resourceId, stage }) => resourceId === dm.id && stage === "display")?.result?.matches.length, expectedDms);
    thread.turns.push({ id: "round-" + thread.turns.length, user: "What happens?", raw, evaluation });
  }
  const reloaded = readSimulation(JSON.parse(JSON.stringify({ activeId: thread.id, threads: [thread] })));
  assert.equal(reloaded.threads[0].turns[1].raw, inputs[1]);
  const next = await composeSimulationMessages(reloaded.threads[0].turns, "Continue", scripts, execute);
  assert.deepEqual(next.map(({ role }) => role), ["user", "assistant", "user", "assistant", "user", "assistant", "user"]);
  assert.ok(next.every(({ content }) => !content.includes("<section") && !content.includes("<status>")));
  assert.ok(next[3].content.includes("DM voice"));
});
