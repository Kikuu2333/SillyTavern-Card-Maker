/**
 * PNG 角色卡导出：SillyTavern 通用格式——PNG tEXt 块 "chara" 内嵌 base64(JSON)。
 * 画布生成底图（渐变 + 名字首字），再手动插入 tEXt chunk（canvas 无法写自定义块）。
 */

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
async function drawBase(name: string): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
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

  const blob: Blob = await new Promise((resolve) =>
    canvas.toBlob((b) => resolve(b!), "image/png"),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/** 在 IHDR 之后插入 tEXt(chara = base64) 块 */
export async function buildPngCard(name: string, json: string): Promise<Uint8Array> {
  const png = await drawBase(name);
  const base64 = btoa(
    new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), ""),
  );
  const keyword = new TextEncoder().encode("chara");
  const textBytes = new TextEncoder().encode(base64);
  const data = concat([keyword, new Uint8Array([0]), textBytes]);
  const type = new TextEncoder().encode("tEXt");
  const chunk = concat([u32(data.length), type, data, u32(crc32(concat([type, data])))]);

  // 签名 8B + IHDR(4len+4type+13data+4crc = 25)
  const insertAt = 8 + 25;
  return concat([png.slice(0, insertAt), chunk, png.slice(insertAt)]);
}
