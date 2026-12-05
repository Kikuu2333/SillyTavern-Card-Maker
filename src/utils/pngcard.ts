const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** 画 512×512 底图 */
export async function drawTextCover(name: string): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建封面画布。");
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, "#3b4a6b");
  grad.addColorStop(1, "#1b2233");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  // 名字首字
  const ch = (name.trim()[0] ?? "卡").toUpperCase();
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = "bold 240px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ch, 256, 250);
  ctx.font = "28px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.fillText((name.trim() || "Character").slice(0, 12), 256, 440);

  return canvasPng(canvas);
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CARD_KEYS = ["chara", "ccv3"] as const;
type CardKey = typeof CARD_KEYS[number];
export type PngCardPayloads = Partial<Record<CardKey, string>>;

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

interface Chunk {
  type: string;
  bytes: Uint8Array;
  data: Uint8Array;
}

function* pngChunks(png: Uint8Array): Generator<Chunk> {
  if (!isPng(png)) throw new Error("文件不是 PNG 图片。");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let cursor = 8;
  while (cursor + 12 <= png.length) {
    const size = view.getUint32(cursor);
    const end = cursor + size + 12;
    if (end > png.length) break;
    const type = decoder.decode(png.subarray(cursor + 4, cursor + 8));
    if (cursor === 8 && (type !== "IHDR" || size !== 13)) break;
    yield { type, bytes: png.subarray(cursor, end), data: png.subarray(cursor + 8, end - 4) };
    if (type === "IEND" && size === 0) return;
    cursor = end;
  }
  throw new Error("PNG 数据块不完整，无法读取图片。");
}

function textKeyword({ type, data }: Chunk): string {
  if (type !== "tEXt" && type !== "zTXt" && type !== "iTXt") return "";
  const end = data.indexOf(0);
  return end > 0 ? decoder.decode(data.subarray(0, end)) : "";
}

function validChunkCrc({ bytes }: Chunk): boolean {
  const end = bytes.length - 4;
  const stored = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(end);
  return crc32(bytes.subarray(4, end)) === stored;
}

function textChunk(keyword: CardKey, json: string): Uint8Array {
  const bytes = encoder.encode(json);
  const binary: string[] = [];
  for (let i = 0; i < bytes.length; i += 16384) {
    binary.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  }
  const type = encoder.encode("tEXt");
  const data = encoder.encode(keyword + "\0" + btoa(binary.join("")));
  const payload = concat([type, data]);
  return concat([u32(data.length), payload, u32(crc32(payload))]);
}

/** Copy the image chunks verbatim and replace all old card chunks. */
export function writePngCard(png: Uint8Array, payloads: PngCardPayloads, assets?: "all" | ReadonlySet<string>): Uint8Array {
  const result = [png.subarray(0, 8)];
  const assetPrefix = "chara-ext-asset_:";
  for (const chunk of pngChunks(png)) {
    const keyword = textKeyword(chunk);
    const lower = keyword.toLowerCase();
    if (lower === "chara" || lower === "ccv3" ||
        (lower.startsWith(assetPrefix) && assets !== "all" && !assets?.has(keyword.slice(assetPrefix.length)))) continue;
    if (!validChunkCrc(chunk)) throw new Error("PNG 的 " + chunk.type + " 数据块校验失败，请更换有效图片。");
    result.push(chunk.bytes);
    if (chunk.type === "IHDR") {
      for (const key of CARD_KEYS) {
        const json = payloads[key];
        if (json !== undefined) result.push(textChunk(key, json));
      }
    }
  }
  return concat(result);
}

/** Prefer valid ccv3 metadata. A corrupt v3 chunk can fall back to chara. */
export function readPngCard(png: Uint8Array): { json: string; usedFallback: boolean } {
  const candidates = new Map<string, Uint8Array[]>();
  for (const chunk of pngChunks(png)) {
    const key = textKeyword(chunk).toLowerCase();
    if (chunk.type === "tEXt" && (key === "ccv3" || key === "chara")) {
      const values = candidates.get(key) ?? [];
      if (validChunkCrc(chunk)) values.push(chunk.data.subarray(chunk.data.indexOf(0) + 1));
      candidates.set(key, values);
    }
  }
  for (const key of ["ccv3", "chara"]) {
    for (const encoded of candidates.get(key) ?? []) {
      try {
        const raw = atob(decoder.decode(encoded));
        const json = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
        const card = JSON.parse(json);
        const data = card?.data;
        const cardFields = ["name", "description", "personality", "scenario", "first_mes", "mes_example"];
        const hasData = data && typeof data === "object" && !Array.isArray(data);
        if (key === "ccv3" ? card?.spec === "chara_card_v3" && hasData :
          cardFields.some((field) => typeof card?.[field] === "string" || typeof data?.[field] === "string") ||
            (card?.spec === "chara_card_v2" && hasData)) {
          return { json, usedFallback: key === "chara" && candidates.has("ccv3") };
        }
      } catch {
        // Continue to the next recognized chunk.
      }
    }
  }
  throw new Error("图片中没有可读取的 chara 或 ccv3 角色卡数据。");
}

export function coverImageType(bytes: Uint8Array): "png" | "jpeg" | "webp" {
  if (isPng(bytes)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (decoder.decode(bytes.subarray(0, 4)) === "RIFF" && decoder.decode(bytes.subarray(8, 12)) === "WEBP") return "webp";
  throw new Error("请选择有效的 PNG、JPG、JPEG 或 WebP 图片。");
}

export function isAnimatedWebp(bytes: Uint8Array): boolean {
  return decoder.decode(bytes.subarray(12, 16)) === "VP8X" && (bytes[20] & 0x02) !== 0;
}

async function canvasPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("无法转换封面图片，请检查图片尺寸及格式。");
  return new Uint8Array(await blob.arrayBuffer());
}

export async function convertCoverToPng(bytes: Uint8Array): Promise<Uint8Array> {
  const type = coverImageType(bytes);
  if (type === "png") return writePngCard(bytes, {});
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/" + type }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建封面画布。");
    context.drawImage(bitmap, 0, 0);
    return await canvasPng(canvas);
  } finally {
    bitmap.close();
  }
}
