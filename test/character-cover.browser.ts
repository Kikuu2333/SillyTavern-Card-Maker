import { loadImportedCover, saveImportedCover } from "../src/features/character/coverStorage";
import { characterBatchFiles } from "../src/features/character/characterBatchFiles";
import { packageCharacterRegex } from "../src/features/regex/characterRegex";
import { createRegexResource } from "../src/features/regex/regexData";
import { parseCharacterCard } from "../src/sillytavern/character";
import { prepareCharacterExport, renderCharacterPng } from "../src/sillytavern/characterExport";
import { parseWorldBook } from "../src/sillytavern/worldbook";
import { convertCoverToPng, coverImageType, readPngCard } from "../src/utils/pngcard";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function blobOf(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (!blob || blob.type !== type) reject(new Error("无法构造 " + type + " 测试图片。"));
    else resolve(blob);
  }, type, 0.95));
}

async function decoded(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
}

async function verify() {
  const canvas = document.createElement("canvas");
  canvas.width = 36;
  canvas.height = 19;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#1a549f";
  ctx.fillRect(0, 0, 12, 19);
  ctx.fillStyle = "rgba(250, 77, 25, 0.5)";
  ctx.fillRect(18, 0, 12, 19);

  const card = parseCharacterCard(JSON.stringify({ name: "浏览器角色", description: "合成资料", first_mes: "你好" }));
  const book = parseWorldBook(JSON.stringify({ name: "内嵌", entries: [{ uid: 1, content: "完整设定", key: ["测试"], keysecondary: ["浏览器"] }] }));
  const prepared = prepareCharacterExport(card, [book], "keep", { container: "png", version: "dual" });
  let cover: Uint8Array | undefined;

  for (const type of ["image/jpeg", "image/webp"]) {
    const input = await blobOf(canvas, type);
    const bytes = new Uint8Array(await input.arrayBuffer());
    cover = await convertCoverToPng(bytes);
    assert(coverImageType(cover) === "png", "导出底图应为 PNG。");
    const png = await renderCharacterPng(card.name, prepared.payloads, { png: cover, original: false });
    const expected = await decoded(input);
    const actual = await decoded(new Blob([png as BlobPart], { type: "image/png" }));
    assert(actual.width === 36 && actual.height === 19, "转换不得改变尺寸或长宽比。");
    assert(expected.pixels.every((pixel, index) => Math.abs(pixel - actual.pixels[index]) <= 2),
      type + " 导出应保留解码后的画面与透明度。");
    assert(type !== "image/webp" || actual.pixels[(30 * 4) + 3] === 0, "WebP 透明像素须保留。");
    const data = JSON.parse(readPngCard(png).json);
    assert(data.spec === "chara_card_v3" && data.data.character_book.entries[0].content === "完整设定",
      "转换后的自定义封面必须包含完整的双块角色卡世界书。");
  }
  assert(cover, "测试必须生成封面。");

  // Simulate a reload with only a reference from workspace JSON.
  const stored = sessionStorage.getItem("test-cover-id");
  if (!stored) {
    const id = await saveImportedCover(cover);
    assert(await saveImportedCover(cover) === id, "相同图片应使用相同的持久化键。");
    sessionStorage.setItem("test-cover-id", id);
    location.reload();
    return;
  }
  const found = await loadImportedCover(stored);
  assert(found, "重新加载后必须能恢复导入封面。");
  const png = await renderCharacterPng(card.name, prepared.payloads, {
    png: new Uint8Array(await found.arrayBuffer()), original: true,
  });
  assert(JSON.parse(readPngCard(png).json).data.name === card.name, "恢复的导入原图应可再封装。");
  const pixels = await decoded(new Blob([png as BlobPart], { type: "image/png" }));
  assert(pixels.width === 36 && pixels.height === 19, "恢复的原图应保留尺寸。");

  const first = createRegexResource();
  const second = createRegexResource();
  const group = { id: "test-group", name: "浏览器测试组", scriptIds: [second.id, first.id] };
  const groupedCard = { ...card, coverId: stored, regexAssociations: [{ kind: "group" as const, id: group.id }] };
  const packaged = packageCharacterRegex(groupedCard, { entries: [first, second], folders: [], groups: [group] });
  const formats = [{ container: "png", version: "v2" }, { container: "png", version: "v3" },
    { container: "png", version: "dual" }] as const;
  const batch = characterBatchFiles(groupedCard, [], { mode: "keep", ids: new Set() }, formats, packaged);
  for (const [index, format] of formats.entries()) {
    const single = prepareCharacterExport(groupedCard, [], "keep", format, undefined, packaged);
    const bytes = await renderCharacterPng(card.name, single.payloads, { png: cover, original: true });
    const { data } = await batch[index].contents();
    assert(data instanceof Uint8Array && data.length === bytes.length && data.every((byte, i) => byte === bytes[i]),
      "单张和批量 PNG 应采用相同的动态组脚本及封装顺序。");
    const scripts = JSON.parse(readPngCard(data).json).data.extensions.regex_scripts;
    assert(scripts[0].id === second.script.id && scripts[1].id === first.script.id, "导出顺序应采用动态组当前顺序。");
  }
  await fetch("/result", { method: "POST", body: "PASS" });
}

void verify().catch((error: unknown) => fetch("/result", { method: "POST", body: String(error) }));
