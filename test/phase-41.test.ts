import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspacePersistence, parseWorkspace, type WorkspaceIO } from "../src/storage/workspacePersistence";
import { artAiCatalog, deleteArtAssets, deleteArtRevision, emptyArtStore, newArtAsset, newArtMeta,
  resolveArtRevision, reverseArtUses, saveArtRevision } from "../src/features/art/model";
import { artPlaceholder, validateArtUrl } from "../src/features/art/remote";
import { analyzeArtBackup, planArtRestore } from "../src/features/art/backup";
import { validateArtStore } from "../src/features/art/storage";

const memory = (initial: string | null) => {
  let raw = initial;
  let failRead = false, failSave = false;
  let recovery: string | null = null;
  let writes = 0;
  const io: WorkspaceIO = {
    async read() { if (failRead) throw Error("read failure"); return raw; },
    async write(content, expected, point) {
      if (failSave || expected !== raw) throw Error("write failure");
      if (point) recovery = raw;
      raw = content;
      writes++;
    },
  };
  return { io, raw: () => raw, recovery: () => recovery, writes: () => writes,
    failures(read: boolean, save: boolean) { failRead = read; failSave = save; },
  };
};

test("workspace distinguishes missing, unreadable, damaged and unsupported snapshots", async () => {
  const missing = memory(null);
  const fresh = createWorkspacePersistence(missing.io, 0);
  await fresh.load();
  assert.equal(fresh.status().kind, "missing");
  assert.deepEqual(await fresh.update({ jsonData: "first" }), { ok: true });
  const denied = memory('{"jsonData":"retain"}');
  denied.failures(true, false);
  const closed = createWorkspacePersistence(denied.io, 0);
  await closed.load();
  assert.equal(closed.status().kind, "read-failed");
  assert.equal((await closed.update({ jsonData: "override" })).ok, false);
  assert.equal(denied.writes(), 0);
  for (const [raw, kind] of [["", "damaged"], ["[]", "damaged"], ['{"worldbooks":{}}', "damaged"],
    ['{"workspaceSchemaVersion":444,"unknown":"retain"}', "unsupported-version"]]) {
    const seed = memory(raw);
    const persisted = createWorkspacePersistence(seed.io, 0);
    await persisted.load();
    assert.equal(persisted.status().kind, kind);
    assert.equal((await persisted.update({ jsonData: "override" })).ok, false);
    assert.equal(seed.raw(), raw);
    assert.equal(seed.writes(), 0);
  }
});

test("failed migration and restore retain exact prior workspace and retry the staged changes", async () => {
  const old = '\uFEFF{\n "character":{"name":"legacy"}, "unknown":{"nested":true}\n}';
  const seed = memory(old);
  seed.failures(false, true);
  const persistence = createWorkspacePersistence(seed.io, 0);
  assert.equal(persistence.status().kind, "loading");
  await persistence.load();
  assert.equal(persistence.status().kind, "loaded");
  assert.equal((await persistence.update({ characters: [{ id: "migrated" }], jsonData: "pending" })).ok, false);
  assert.equal(persistence.status().kind, "migration-failed");
  assert.equal(seed.raw(), old);
  seed.failures(false, false);
  assert.deepEqual(await persistence.retry(), { ok: true });
  assert.equal(persistence.status().kind, "saved");
  assert.equal(seed.recovery(), old);
  assert.deepEqual(JSON.parse(seed.raw()!).unknown, { nested: true });

  const broken = memory("incomplete original");
  const gate = createWorkspacePersistence(broken.io, 0);
  await gate.load();
  broken.failures(false, true);
  await assert.rejects(gate.restore('{"jsonData":"replacement"}'), /failure/);
  assert.equal(broken.raw(), "incomplete original");
  broken.failures(false, false);
  await gate.restore('{"jsonData":"replacement"}');
  assert.equal(broken.recovery(), "incomplete original");
  assert.equal(parseWorkspace(broken.raw()!).jsonData, "replacement");
  assert.equal((await gate.update({ jsonData: "other write" })).ok, false);
});

test("serialized writes preserve merged feature slices and a failed old snapshot never overwrites new edits", async () => {
  const seed = memory('{"jsonData":"prior","extension":42}');
  const persistence = createWorkspacePersistence(seed.io, 0);
  await persistence.load();
  seed.failures(false, true);
  const old = persistence.update({ jsonData: "old draft" });
  assert.equal(persistence.status().kind, "pending");
  assert.equal((await old).ok, false);
  assert.equal(persistence.status().kind, "failed");
  assert.equal(parseWorkspace(seed.raw()!).jsonData, "prior");
  seed.failures(false, false);
  const results = await Promise.all([
    persistence.update({ jsonData: "new draft", regexLibrary: { entries: [], folders: [], groups: [] } }),
    persistence.update({ worldbooks: [{ id: "book" }], characters: [{ id: "card" }], presets: [{ id: "preset" }] }),
    persistence.update((current) => ({ prompts: { ...current.prompts, character: "card prompt" } })),
    persistence.update((current) => ({ prompts: { ...current.prompts, worldbook: "book prompt" } })),
  ]);
  assert(results.every((result) => result.ok));
  const current = JSON.parse(seed.raw()!);
  assert.equal(current.jsonData, "new draft");
  assert.equal(current.extension, 42);
  assert.equal(current.characters[0].id, "card");
  assert.equal(current.presets[0].id, "preset");
  assert.equal(current.worldbooks[0].id, "book");
  assert.deepEqual(current.prompts, { character: "card prompt", worldbook: "book prompt" });
  assert.equal(seed.writes(), 1);
});

test("writes in flight acknowledge their own batch and a second window cannot overwrite a new original", async () => {
  let release!: () => void;
  let enter!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { enter = resolve; });
  const seed = memory(null);
  const a = createWorkspacePersistence({ ...seed.io, async write(body, prior, recovery) {
    if (!seed.writes()) { enter(); await held; }
    return seed.io.write(body, prior, recovery);
  } }, 0);
  const b = createWorkspacePersistence(seed.io, 0);
  await Promise.all([a.load(), b.load()]);
  const first = a.update({ jsonData: "first" });
  await started;
  const second = a.update({ jsonData: "latest", links: [] });
  release();
  assert((await first).ok);
  assert((await second).ok);
  assert(!(await b.update({ jsonData: "stale" })).ok);
  assert.equal(parseWorkspace(seed.raw()!).jsonData, "latest");
});

test("independent IDs, pinned revisions, retained history, deletion and AI directory", () => {
  const asset = newArtAsset(newArtMeta("Asset"), { type: "remote-image", url: null });
  const independent = newArtAsset(asset.meta, asset.revisions[0].source);
  assert.notEqual(independent.id, asset.id);
  let store = { ...emptyArtStore(), assets: [asset, independent] };
  store.uses = [
    { id: "U1", owner: { kind: "project", id: "P1" }, asset: { id: asset.id } },
    { id: "U2", owner: { kind: "greeting", id: "G1" }, asset: { id: asset.id, revision: 1 } },
  ];
  for (let i = 0; i < 22; i++) store = saveArtRevision(store, asset.id, { type: "remote-image", url: "https://example.com/" + i }, "fixture");
  validateArtStore(store);
  assert.equal(resolveArtRevision(store, { id: asset.id })?.revision.number, 23);
  assert.equal(resolveArtRevision(store, { id: asset.id, revision: 1 })?.revision.source.type, "remote-image");
  assert.equal(store.assets[0].revisions.length, 13);
  assert.throws(() => deleteArtAssets(store, new Set([asset.id])), /引用/);
  assert.throws(() => deleteArtRevision(store, asset.id, 1), /引用/);
  const old = resolveArtRevision(store, { id: asset.id, revision: 1 })!.revision;
  const restored = saveArtRevision(store, asset.id, old.source, "restore");
  assert.equal(reverseArtUses(restored, asset.id).length, 2);
  assert.equal(resolveArtRevision(restored, { id: asset.id })?.revision.number, 24);
  assert(!JSON.stringify(artAiCatalog(restored)).includes("https://"));
});

test("backup conflicts require explicit choice and fixed versions remain unambiguous", () => {
  const asset = newArtAsset(newArtMeta("Existing"), { type: "remote-image", url: null });
  const base = { ...emptyArtStore(), assets: [asset], uses: [{ id: "old", owner: { kind: "regex" as const, id: "existing" }, asset: { id: asset.id, revision: 1 } }] };
  const rival = { ...asset, meta: newArtMeta("Incoming"), revisions: [{ ...asset.revisions[0], source: { type: "remote-image" as const, url: "https://example.com/image.png" } }] };
  const backup = { store: { ...emptyArtStore(), assets: [rival], uses: [{ id: "new", owner: { kind: "preset" as const, id: "incoming" }, asset: { id: asset.id, revision: 1 } }] }, blobs: new Map() };
  assert.equal(analyzeArtBackup(base, backup).conflicts.length, 1);
  const keep = planArtRestore(base, backup, "keep");
  assert.equal(keep.store.assets.length, 1);
  assert.equal(keep.notes.length, 1);
  assert.equal(keep.store.uses.length, 1);
  const copy = planArtRestore(base, backup, "copy").store;
  assert.equal(copy.assets.length, 2);
  assert.notEqual(copy.uses[1].asset.id, asset.id);
  assert.deepEqual(resolveArtRevision(copy, copy.uses[1].asset)?.revision.source, rival.revisions[0].source);
  const update = planArtRestore(base, backup, "update").store;
  assert.equal(update.assets[0].current, 2);
  assert.equal(update.uses[1].asset.revision, 2);
  assert.equal(update.uses[0].asset.revision, 1);
  assert.deepEqual(resolveArtRevision(update, update.uses[0].asset)?.revision.source, asset.revisions[0].source);
  assert.throws(() => validateArtStore({ ...base, schemaVersion: 77 }), /schemaVersion/);
  assert.throws(() => validateArtStore({ ...base, uses: [{ ...base.uses[0], asset: { id: asset.id, revision: 88 } }] }), /指定修订/);
  assert.throws(() => validateArtStore({ ...base, folders: [{ id: "cycle", parentId: "cycle", name: "folder" }] }), /循环/);
});

test("URL policy and categorized placeholders reject unsafe external inputs", () => {
  assert.equal(validateArtUrl(""), null);
  assert.equal(validateArtUrl("HTTPS://example.com/crest.webp"), "https://example.com/crest.webp");
  assert.equal(validateArtUrl("https://[2606:4700::1111]/"), "https://[2606:4700::1111]/");
  for (const value of ["http://example.com", "https://a@host.com", "https://@example.com", "https://example.com:444",
    "https://127.1", "https://0x7f000001", "https://[::1]", "https://[::ffff:8.8.8.8]", "https://www.local",
    "https://100.64.0.1", "https://169.254.1.2", "file:///tmp/file", "https://site.example/#fragment"]) {
    assert.throws(() => validateArtUrl(value), value);
  }
  const meta = { ...newArtMeta("Fixture"), dominantColor: "#123456", transparent: true };
  const results = Object.fromEntries((["avatar", "portrait", "background", "texture", "ornament"] as const)
    .map((role) => [role, artPlaceholder({ ...meta, role })]));
  assert.equal(new Set(Object.values(results)).size, 5);
  assert.match(results.portrait, /viewBox="0 0 240 360"/);
  assert.match(results.background, /#123456/);
  assert(!results.background.includes('opacity=".17"'));
  assert.match(artPlaceholder({ ...meta, aspectRatio: 3 }), /viewBox="0 0 720 240"/);
});
