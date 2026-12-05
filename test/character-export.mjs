import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { parseCharacterCard, V2_FALLBACK_NOTE, characterEmbeddedAssetPaths } from "./tmp-card-character.mjs";
import { parseWorldBook, buildWorldBookJson } from "./tmp-card-worldbook.mjs";
import { normalizeWorldBook } from "./tmp-card-worldbookData.mjs";
import { extractCharacterBook, packageCharacterBook } from "./tmp-card-characterBook.mjs";
import { prepareCharacterExport, renderCharacterPng } from "./tmp-card-characterExport.mjs";
import { convertCoverToPng, readPngCard, writePngCard } from "./tmp-card-pngcard.mjs";

const card = parseCharacterCard(JSON.stringify({ name: "合成卡", description: "简介", first_mes: "你好" }));
const book = parseWorldBook(JSON.stringify({
  name: "北区", scan_depth: 6, token_budget: 250, recursive_scanning: true, extensions: { book_custom: { a: 1 } },
  entries: {
    7: {
      uid: 7, name: "站台", comment: "站台备注", key: ["地铁"], keysecondary: ["夜晚"], content: "列车停运。",
      disable: true, constant: true, selective: true, selectiveLogic: 3, order: 52, position: 4, depth: 2,
      role: "assistant", probability: 35, useProbability: false, excludeRecursion: true, preventRecursion: true,
      delayUntilRecursion: 2, group: "地点, 共用", groupOverride: true, groupWeight: 42, scanDepth: 9,
      caseSensitive: true, matchWholeWords: false, useGroupScoring: true, sticky: 3, cooldown: 4, delay: 5,
      matchCreatorNotes: true, ignoreBudget: true, triggers: ["quiet"], displayIndex: 43, addMemo: false,
      customX: { enabled: true }, extensions: { otherVendor: { a: 42 }, group: "旧组", inclusion_group: ["共用"] },
    },
    42: { uid: 42, name: "空白", key: [], keysecondary: [], content: "", order: 90, position: 1 },
  },
}));
book.folders = [{ id: "a", name: "父文件夹", parentId: null }, { id: "b", name: "子文件夹", parentId: "a" }];
Object.assign(book.entries[0], { folderId: "b", displayOrder: 99 });
Object.assign(book.entries[1], { folderId: "a", displayOrder: 1 });
const other = parseWorldBook(JSON.stringify({
  name: "南区", scan_depth: 1, recursive_scanning: false, extensions: { another: 9 },
  entries: [
    { uid: 7, name: "站台", key: ["另外"], content: "不同站台", group: "共用", order: 8, extensions: { inclusion_group: "共用" } },
    { uid: 99, name: "另一个同正文", content: "列车停运。", position: 2 },
  ],
}));

function json(version, cards = card, books = [book], mode = "keep") {
  return prepareCharacterExport(cards, books, mode, { container: "json", version });
}

test("V2 单本保留文件夹中的所有条目、顺序、启用状态和来源 ID", () => {
  const restored = normalizeWorldBook(JSON.parse(JSON.stringify(book)));
  const { data } = JSON.parse(json("v2", card, [restored]).json);
  const exported = data.character_book;
  assert.equal(exported.scan_depth, 6);
  assert.equal(exported.token_budget, 250);
  assert.equal(exported.recursive_scanning, true);
  assert.deepEqual(exported.extensions.book_custom, { a: 1 });
  assert.deepEqual(exported.entries.map((e) => [e.id, e.name, e.comment, e.insertion_order]), [
    [7, "站台", "站台备注", 52], [42, "空白", "空白", 90],
  ]);
  const [entry, blank] = exported.entries;
  assert.deepEqual([entry.keys, entry.secondary_keys], [["地铁"], ["夜晚"]]);
  assert.deepEqual([entry.enabled, entry.constant, entry.selective], [false, true, true]);
  assert.deepEqual([blank.keys, blank.secondary_keys, blank.content, blank.enabled], [[], [], "", true]);
  assert.equal(JSON.stringify(exported).includes("子文件夹"), false);
  assert.equal(JSON.stringify(exported).includes("displayOrder"), false);
  assert.deepEqual(entry.extensions, {
    otherVendor: { a: 42 }, group: "地点, 共用", inclusion_group: ["共用"], exclude_recursion: true,
    prevent_recursion: true, delay_until_recursion: 2, display_index: 43, probability: 35, useProbability: false,
    depth: 2, selectiveLogic: 3, outlet_name: "", group_override: true, group_weight: 42, scan_depth: 9,
    case_sensitive: true, match_whole_words: false, use_group_scoring: true, automation_id: "", role: 2,
    vectorized: false, sticky: 3, cooldown: 4, delay: 5, match_persona_description: false,
    match_character_description: false, match_character_personality: false, match_character_depth_prompt: false,
    match_scenario: false, match_creator_notes: true, triggers: ["quiet"], ignore_budget: true, group_priority: true,
    position: 4, "stcm/character_book": {
      world_info_fields: { addMemo: false, customX: { enabled: true } }, world_info_extensions: { group: "旧组" },
    },
  });
  assert.deepEqual([entry.position, blank.position, entry.case_sensitive], ["after_char", "after_char", true]);
});

test("V2 多本：同标题和同正文保留，重 ID 与跨书分组冲突独立，整书差异有提示", () => {
  const expectedSources = structuredClone([book, other]);
  const output = json("v2", card, [book, other, book]);
  const embedded = JSON.parse(output.json).data.character_book;
  assert.deepEqual(embedded.entries.map((e) => [e.id, e.name, e.content]), [
    [7, "站台", "列车停运。"], [42, "空白", ""], [0, "站台", "不同站台"], [99, "另一个同正文", "列车停运。"],
  ]);
  assert.deepEqual(embedded.entries[2].extensions["stcm/character_book"], {
    original_id: 7, original_groups: { group: "共用", inclusion_group: "共用" },
  });
  assert.equal(embedded.entries[2].extensions.group, "共用 [2]");
  assert.equal(embedded.entries[2].extensions.inclusion_group, "共用 [2]");
  assert.equal(embedded.scan_depth, 6);
  assert.deepEqual(embedded.extensions["stcm/character_book"].additional_sources, [{
    scan_depth: 1, recursive_scanning: false, name: "南区", extensions: { another: 9 },
  }]);
  assert.deepEqual([output.selectedCount, output.entryCount], [4, 4]);
  for (const topic of ["整书配置", "重名分组", "条目 ID"]) assert.ok(output.warnings.some((line) => line.includes(topic)));
  assert.deepEqual([book, other], expectedSources);
  assert.equal(json("v2", card, [book, other, book]).json, output.json);
});

test("默认保留原书，合并或替换需选择，对原角色卡与所选书无写入", () => {
  const source = JSON.parse(json("v3").json);
  const imported = parseCharacterCard(JSON.stringify(source));
  const expected = structuredClone(imported);
  const output = JSON.parse(json("v3", imported, [other]).json).data.character_book;
  assert.deepEqual(output, source.data.character_book);
  const merged = json("v3", imported, [other], "merge");
  const replaced = json("v3", imported, [other], "replace");
  assert.deepEqual([merged.originalCount, merged.selectedCount, merged.entryCount, replaced.entryCount], [2, 2, 4, 2]);
  assert.equal(JSON.parse(replaced.json).data.character_book.name, "南区");
  assert.throws(() => json("v3", imported, [], "replace"), /请选择/);
  assert.equal(JSON.parse(json("v3", card, []).json).data.character_book, undefined);
  assert.deepEqual(imported, expected);
  const extracted = extractCharacterBook(imported.extra.character_book, "角色");
  const standalone = buildWorldBookJson(extracted);
  assert.equal(standalone.entries[0].disable, true);
  assert.equal(standalone.entries[0].depth, 2);
  assert.equal(standalone.entries[0].comment, "站台备注");
  assert.deepEqual(standalone.entries[0].extensions.otherVendor, { a: 42 });
  extracted.entries[0].content = "改动副本";
  assert.deepEqual(imported, expected);
});

test("V3 标准必填项、专有字段、未知扩展和书可导入、编辑和重新导出", () => {
  const v3 = JSON.parse(json("v3").json);
  assert.deepEqual(Object.keys(v3), ["spec", "spec_version", "data"]);
  assert.deepEqual(v3.data.group_only_greetings, []);
  assert.ok(v3.data.character_book.entries.every((e) => typeof e.use_regex === "boolean"));
  Object.assign(v3.data, {
    group_only_greetings: ["群聊好"], nickname: "昵称", assets: [{ type: "icon", name: "main", uri: "__asset:Icon.png", ext: "png" }],
    creator_notes_multilingual: { zh: "说明" }, source: ["synthetic"], creation_date: 12345, modification_date: 67890,
    extensions: { unknown_card_extension: { a: "b" } }, unknown_data_field: "保留",
  });
  v3.data.character_book.entries[0].id = "abc";
  const imported = parseCharacterCard(JSON.stringify(v3));
  imported.description = "编辑过的简介";
  const v2 = json("v2", imported);
  const downgraded = JSON.parse(v2.json);
  assert.ok(v2.warnings.some((warning) => warning.includes("group_only_greetings")));
  assert.ok(v2.warnings.some((warning) => warning.includes("条目 ID")));
  assert.equal(downgraded.data.group_only_greetings, undefined);
  assert.deepEqual(downgraded.data.extensions["stcm/ccv3_fields"].assets, v3.data.assets);
  const rebuilt = JSON.parse(json("v3", parseCharacterCard(v2.json), [], "keep").json);
  for (const field of ["group_only_greetings", "nickname", "assets", "creator_notes_multilingual", "source", "creation_date", "modification_date", "unknown_data_field"]) {
    assert.deepEqual(rebuilt.data[field], v3.data[field], field);
  }
  assert.equal(rebuilt.data.description, imported.description);
  assert.deepEqual(rebuilt.data.extensions.unknown_card_extension, { a: "b" });
  assert.equal(rebuilt.data.character_book.entries[0].extensions["stcm/character_book/2"].original_id, "abc");
});

function chunk(name, data) {
  const payload = Buffer.concat([Buffer.from(name), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(payload));
  return Buffer.concat([head, payload, tail]);
}

const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const pixels = Buffer.from([0, 20, 40, 60, 255, 10, 50, 90, 127]);
const image = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
  chunk("tEXt", Buffer.from("Comment\0synthetic")), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0)),
]);
function inspect(png) {
  const bytes = Buffer.from(png);
  const chunks = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const end = offset + 8 + length;
    const data = bytes.subarray(offset + 8, end);
    assert.equal(crc32(bytes.subarray(offset + 4, end)), bytes.readUInt32BE(end));
    chunks.push({ type, data });
    offset = end + 4;
  }
  return chunks;
}
function payloads(png) {
  return Object.fromEntries(inspect(png).filter(({ type }) => type === "tEXt").flatMap(({ data }) => {
    const index = data.indexOf(0);
    const key = data.toString("ascii", 0, index);
    return ["chara", "ccv3"].includes(key) ? [[key, JSON.parse(Buffer.from(data.subarray(index + 1).toString(), "base64").toString("utf8"))]] : [];
  }));
}

test("自定义 PNG 的尺寸、RGBA 像素及非角色卡数据保持原样，JSON 与 PNG 内容统一", async () => {
  const priorPng = writePngCard(image, { chara: JSON.stringify({ name: "旧卡" }), ccv3: JSON.stringify({ name: "旧 V3" }) });
  const priorCopy = Buffer.from(priorPng);
  const cover = { png: await convertCoverToPng(priorPng), original: false };
  for (const version of ["v2", "v3", "dual"]) {
    const prepared = prepareCharacterExport(card, [book, other], "keep", { container: "png", version });
    const written = await renderCharacterPng(card.name, prepared.payloads, cover);
    const decoded = payloads(written);
    const read = JSON.parse(readPngCard(written).json);
    assert.deepEqual(read, JSON.parse(json(version === "dual" ? "v3" : version, card, [book, other]).json));
    assert.deepEqual(Object.keys(decoded), version === "dual" ? ["chara", "ccv3"] : [version === "v2" ? "chara" : "ccv3"]);
    if (version === "dual") {
      assert.deepEqual(decoded.ccv3.data.character_book, decoded.chara.data.character_book);
      assert.match(decoded.chara.data.creator_notes, new RegExp(V2_FALLBACK_NOTE));
    }
    assert.equal(read.data.character_book.entries.length, 4);
    assert.deepEqual(Buffer.from(writePngCard(written, {})), image);
    assert.deepEqual(inflateSync(inspect(written).find((c) => c.type === "IDAT").data), pixels);
    assert.deepEqual(inspect(written)[0].data, ihdr);
  }
  assert.deepEqual(Buffer.from(priorPng), priorCopy);
});

test("旧 tEXt、zTXt、iTXt 全部清理，只有当前角色引用的原图资源可复用", () => {
  const old = Buffer.concat([image.subarray(0, 33),
    chunk("tEXt", Buffer.from("CHARA\0old")),
    chunk("iTXt", Buffer.from("ccv3\0old")),
    chunk("zTXt", Buffer.from("Chara\0old")),
    chunk("tEXt", Buffer.from("chara-ext-asset_:Icon.png\0related")),
    chunk("tEXt", Buffer.from("chara-ext-asset_:unrelated.png\0private")), image.subarray(33)]);
  const assetCard = { ...card, extra: { assets: [{ uri: "__asset:Icon.png" }] } };
  const stripped = writePngCard(old, {}, characterEmbeddedAssetPaths(assetCard));
  const texts = (png) => inspect(png).filter((c) => c.type.endsWith("TXt") || c.type === "tEXt").map((c) => c.data.toString());
  assert.deepEqual(texts(stripped), ["chara-ext-asset_:Icon.png\0related", "Comment\0synthetic"]);
  assert.deepEqual(texts(writePngCard(old, {})), ["Comment\0synthetic"]);
  const dual = writePngCard(stripped, { chara: JSON.stringify({ name: "良好" }), ccv3: "malformed" }, "all");
  assert.equal(readPngCard(dual).usedFallback, true);
  assert.equal(JSON.parse(readPngCard(dual).json).name, "良好");
  assert.throws(() => readPngCard(image), /没有可读取/);
  assert.throws(() => readPngCard(image.subarray(0, image.length - 1)), /不完整/);
  const corrupt = Buffer.from(image);
  const idatTypeAt = corrupt.indexOf("IDAT");
  corrupt[idatTypeAt + 4] ^= 0xff;
  assert.throws(() => writePngCard(corrupt, {}), /IDAT 数据块校验失败/);
});

test("导出只接收所选角色数据及世界书，不序列化工作区、图片引用或 AI 状态", () => {
  const values = { apiKey: "PRIVATE_ONE", apiProfiles: ["PRIVATE_TWO"], messages: ["PRIVATE_THREE"], skills: ["PRIVATE_FOUR"],
    workspaces: ["PRIVATE_FIVE"], reference: "PRIVATE_SIX", coverId: "PRIVATE_SEVEN", attachments: ["PRIVATE_EIGHT"] };
  const derived = { ...card, ...values };
  const world = { ...book, ...values };
  const before = structuredClone([derived, world]);
  const { json, payloads } = prepareCharacterExport(derived, [world], "keep", { container: "png", version: "dual" });
  for (const contents of [json, payloads.chara, payloads.ccv3]) assert.doesNotMatch(contents, /PRIVATE_/);
  assert.deepEqual([derived, world], before);
  assert.deepEqual(packageCharacterBook(undefined, [], "keep").warnings, []);
});
