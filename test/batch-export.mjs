import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCharacterCard } from "./tmp-batch-character.mjs";
import { parseWorldBook, worldBookToJsonText } from "./tmp-batch-worldbook.mjs";
import { normalizeWorldBook, copyWorldBook, readWorldBookBackup, worldBookBackupText } from "./tmp-batch-worldbookData.mjs";
import { prepareCharacterExport, renderCharacterPng } from "./tmp-batch-characterExport.mjs";
import { readPngCard, writePngCard } from "./tmp-batch-pngcard.mjs";
import { defaultBookPackaging, findEditableCharacterBook, linkedBookIds, linkedBookPackaging,
  prepareEditableCharacterBook, replaceCharacterBookLink } from "./tmp-batch-embeddedWorldBook.mjs";
import { characterBatchFiles } from "./tmp-batch-characterBatchFiles.mjs";
import { writeBatchFiles } from "./tmp-batch-batchExport.mjs";

const basePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwCoiqBwADUAF0yfv/fQAAAABJRU5ErkJggg==", "base64");
const v2 = { container: "json", version: "v2" };
const v3 = { container: "json", version: "v3" };
const dual = { container: "png", version: "dual" };
const role = parseCharacterCard(JSON.stringify({ name: "重名", description: "一张卡", first_mes: "你好" }));
const original = parseWorldBook(JSON.stringify({
  name: "同名书", entries: [{ uid: 10, key: ["主"], keysecondary: ["次"], content: "原正文", order: 40, disable: true }],
}));

function finalBook(card, books, mode, editable) {
  return JSON.parse(prepareCharacterExport(card, books, mode, v3, editable).json).data.character_book;
}

test("自制 V2/V3 JSON 与双块 PNG 可导入、提取、关联、落盘恢复、修改并重新封装", async () => {
  const prepared = prepareCharacterExport(role, [original], "merge", dual);
  const image = await renderCharacterPng(role.name, prepared.payloads, { png: basePng, original: false });
  for (const data of [prepareCharacterExport(role, [original], "merge", v2).json,
    prepareCharacterExport(role, [original], "merge", v3).json, readPngCard(image).json]) {
    const imported = parseCharacterCard(data);
    const { card, book } = prepareEditableCharacterBook(imported, [original]);
    assert.ok(book);
    assert.notEqual(book.id, original.id);
    assert.equal(book.name, original.name);
    assert.equal(book.embeddedFromCardId, card.id);
    const link = replaceCharacterBookLink([], card.id, undefined, book.id);
    const saved = JSON.parse(JSON.stringify({ characters: [card], worldbooks: [original, book], links: link }));
    const liveBook = normalizeWorldBook(saved.worldbooks[1]);
    saved.worldbooks[1] = liveBook;
    assert.equal(findEditableCharacterBook(saved.characters[0], saved.worldbooks), liveBook);
    assert.deepEqual([...linkedBookIds(saved.links, card.id)], [book.id]);

    liveBook.entries[0].content = "编辑后的正文";
    liveBook.entries[0].enabled = true;
    liveBook.entries[0].keys = ["主 2"];
    const reopened = saved.characters[0];
    const byDefault = defaultBookPackaging(reopened, saved.worldbooks);
    assert.equal(byDefault.mode, "edited");

    const merged = finalBook(reopened, [original, liveBook, liveBook], "edited", liveBook);
    assert.deepEqual(merged.entries.map((entry) => entry.content), ["编辑后的正文", "原正文"]);
    assert.deepEqual(merged.entries[0].keys, ["主 2"]);
    assert.deepEqual(merged.entries[0].secondary_keys, ["次"]);
    assert.equal(merged.entries[0].enabled, true);
    assert.equal(merged.entries[1].enabled, false);
    assert.equal(reopened.extra.character_book.entries[0].content, "原正文");
    assert.equal(original.entries[0].content, "原正文");
    assert.equal(finalBook(reopened, [liveBook], "merge", liveBook).entries.length, 1);
    assert.equal(finalBook(reopened, [liveBook], "merge", liveBook).entries[0].content, "原正文");
    assert.equal(finalBook(reopened, [liveBook], "replace", liveBook).entries[0].content, "编辑后的正文");
  }
});

test("外部卡和此前仅保留原始数据的旧卡可补提取，未知扩展与字段在编辑后保留", () => {
  const external = parseCharacterCard(JSON.stringify({
    spec: "chara_card_v3", spec_version: "3.0",
    data: { name: "外部角色", group_only_greetings: [], character_book: {
      name: "同名书", customBookProperty: { nested: true }, extensions: { otherVendorBook: 99 },
      entries: [{ id: 71, name: "条目", comment: "备注", keys: ["主"], secondary_keys: ["次"], enabled: true,
        content: "原正文", constant: true, selective: true, insertion_order: 24, position: "after_char",
        use_regex: false, customEntryProperty: ["vendor"], extensions: { role: 2, group: "地名", otherVendorEntry: { a: 1 } } }],
    } },
  }));
  const untouched = structuredClone(external);
  assert.equal(defaultBookPackaging(external, [original]).mode, "keep");
  assert.equal(findEditableCharacterBook(external, [original]), undefined);
  const future = prepareEditableCharacterBook(external, [original]);
  assert.ok(future.book);
  assert.notEqual(future.book.id, original.id);
  assert.deepEqual(external, untouched);
  assert.equal(prepareEditableCharacterBook(future.card, [original, future.book]).book, undefined);
  assert.equal(findEditableCharacterBook(future.card, [copyWorldBook(future.book)]), undefined);
  const backup = readWorldBookBackup(worldBookBackupText(future.book));
  assert.equal(backup.embeddedFromCardId, undefined);
  assert.equal(findEditableCharacterBook(future.card, [backup]), undefined);
  assert.equal(findEditableCharacterBook(future.card, [{ ...future.book, embeddedFromCardId: "different" }]), undefined);
  future.book.entries[0].content = "改写";
  const edited = finalBook(future.card, [], "edited", future.book);
  assert.equal(edited.customBookProperty.nested, true);
  assert.equal(edited.extensions.otherVendorBook, 99);
  assert.deepEqual(edited.entries[0].customEntryProperty, ["vendor"]);
  assert.deepEqual(edited.entries[0].extensions.otherVendorEntry, { a: 1 });
  assert.deepEqual([edited.entries[0].content, edited.entries[0].comment, edited.entries[0].id], ["改写", "备注", 71]);
  assert.equal(JSON.stringify(edited).includes("embeddedEntryIndex"), false);
  assert.equal(JSON.stringify(edited).includes("embeddedFromCardId"), false);
  assert.equal(finalBook(future.card, [], "edited").entries[0].content, "原正文");
});

test("按关联配置封装使用稳定 ID，替换和重试保留其他联动", () => {
  const first = prepareEditableCharacterBook(parseCharacterCard(prepareCharacterExport(role, [original], "merge", v2).json), []);
  const id = first.card.id;
  const other = { a: { kind: "worldbook", id: original.id }, b: { kind: "character", id } };
  let links = replaceCharacterBookLink([other], id, undefined, first.book.id);
  assert.deepEqual(links, replaceCharacterBookLink(links, id, undefined, first.book.id));
  const packaging = linkedBookPackaging(first.card, [original, first.book], linkedBookIds(links, id));
  assert.equal(packaging.mode, "edited");
  assert.deepEqual([...packaging.ids], [original.id]);
  links = replaceCharacterBookLink(links, id, first.book.id);
  assert.deepEqual(links, [other]);
  assert.equal(linkedBookPackaging(role, [original], new Set()).mode, "keep");
});

test("批量文件生成支持两张角色卡的 JSON 与 PNG，并优先复用原封面", async (t) => {
  const { card, book } = prepareEditableCharacterBook(
    parseCharacterCard(prepareCharacterExport(role, [original], "merge", v2).json), [],
  );
  card.coverId = "fixture";
  book.entries[0].content = "编辑版资料";
  let coverReads = 0;
  globalThis.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          close() {},
          transaction: () => ({ objectStore: () => ({ get: () => {
            coverReads++;
            const read = {};
            queueMicrotask(() => {
              read.result = new Blob([basePng], { type: "image/png" });
              read.onsuccess();
            });
            return read;
          } }) }),
        };
        request.onsuccess();
      });
      return request;
    },
  };
  globalThis.document = {
    createElement() {
      return {
        getContext: () => ({ createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, fillText() {} }),
        toBlob: (done) => done(new Blob([basePng])),
      };
    },
  };
  t.after(() => { delete globalThis.indexedDB; delete globalThis.document; });
  const cards = [card, role];
  const files = cards.flatMap((item) => characterBatchFiles(item, [book], defaultBookPackaging(item, [book]), [v3, dual]));
  assert.equal(files.length, 4);
  for (const [index, batchFile] of files.entries()) {
    const { data } = await batchFile.contents();
    const json = JSON.parse(typeof data === "string" ? data : readPngCard(data).json);
    assert.equal(json.spec, "chara_card_v3");
    assert.equal(json.data.character_book?.entries[0].content, index < 2 ? "编辑版资料" : undefined);
    if (typeof data !== "string") assert.deepEqual(Buffer.from(writePngCard(data, {})), basePng);
  }
  assert.equal(coverReads, 1);
});

test("多本标准 JSON 写入真实目录，目标重名跳过，本批重名编号，单个失败继续", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "stcm-batch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "角色.json"), "existing user file");
  const book1 = { ...original, name: "角色" };
  const book2 = { ...original, name: "角色", entries: [] };
  const book3 = { ...original, name: "AUX.png" };
  const batch = [book1, book2, book3].map((book) => ({
    name: book.name, extension: "json", fallback: "worldbook", contents: () => ({ data: worldBookToJsonText(book) }),
  }));
  batch.splice(2, 0, {
    name: "失败样本", extension: "json", fallback: "worldbook", contents: () => { throw new Error("合成失败原因"); },
  });
  const written = await writeBatchFiles(batch, {
    exists: async (name) => {
      try { await stat(join(dir, name)); return true; }
      catch (error) { if (error.code === "ENOENT") return false; throw error; }
    },
    writeNew: async (name, data) => writeFile(join(dir, name), data, { flag: "wx" }),
  });
  assert.deepEqual(written.map(({ filename, status }) => [filename, status]), [
    ["角色.json", "skipped"], ["角色 (2).json", "success"], ["失败样本.json", "failed"], ["_AUX.png.json", "success"],
  ]);
  assert.match(written[0].reason, /已存在/);
  assert.match(written[1].reason, /追加序号/);
  assert.equal(written[2].reason, "合成失败原因");
  assert.equal(await readFile(join(dir, "角色.json"), "utf8"), "existing user file");
  assert.deepEqual(JSON.parse(await readFile(join(dir, "角色 (2).json"), "utf8")).entries, {});
  const archived = JSON.parse(await readFile(join(dir, "_AUX.png.json"), "utf8"));
  assert.ok(!Array.isArray(archived.entries));
  assert.deepEqual(archived.entries["0"].keysecondary, ["次"]);
  assert.equal(archived.entries["0"].disable, true);

  const [race] = await writeBatchFiles([batch[0]], {
    exists: async () => false,
    writeNew: async (name, data) => writeFile(join(dir, name), data, { flag: "wx" }),
  });
  assert.equal(race.status, "failed");
  assert.equal(await readFile(join(dir, "角色.json"), "utf8"), "existing user file");
});
