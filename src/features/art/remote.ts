import { isTauri } from "../../utils/fileio";
import type { ArtMeta } from "./model";

const MAX_IMAGE_BYTES = 8 * 1024 ** 2;
const forbiddenSuffix = /(?:^|\.)(?:localhost|local|internal|home\.arpa|test|invalid|onion|lan)$/i;

function publicIPv4(host: string): boolean {
  const [a, b, c] = host.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}

function publicIPv6(host: string): boolean {
  const [first, second] = host.slice(1, -1).split(":").map((part) => parseInt(part || "0", 16));
  return first >= 0x2000 && first < 0x4000 && first !== 0x2002 &&
    !(first === 0x2001 && (second < 0x0200 || second === 0x0db8)) && !(first === 0x3fff && second < 0x1000);
}

const ipv4 = /^\d+(?:\.\d+){3}$/;
export function validateArtUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const authority = /^https:\/\/([^/?#]+)/i.exec(text)?.[1];
  if (text.length > 4096 || !authority || authority.includes("@") || /[\u0000-\u0020\u007f\\#]/.test(text)) {
    throw new Error("请输入标准 HTTPS 图片链接，链接不能包含凭据、空白或片段。");
  }
  let url: URL;
  try { url = new URL(text); } catch { throw new Error("HTTPS 图片链接格式无效。"); }
  const host = url.hostname.replace(/\.$/, "");
  if (url.port || forbiddenSuffix.test(host) || (!host.includes(".") && !host.startsWith("[")) ||
      (ipv4.test(host) && !publicIPv4(host)) || (host.startsWith("[") && !publicIPv6(host))) {
    throw new Error("图床链接必须使用标准 HTTPS 端口和公共网络地址。");
  }
  if (host !== url.hostname) url.hostname = host;
  return url.href;
}

export function artPlaceholder(meta: ArtMeta): string {
  const defaults = { avatar: 1, portrait: 2 / 3, background: 16 / 9, texture: 1, ornament: 2 };
  const value = meta.aspectRatio ?? defaults[meta.role] ?? 1;
  const ratio = Number.isFinite(value) ? Math.max(0.1, Math.min(10, value)) : 1;
  const width = ratio >= 1 ? Math.round(240 * ratio) : 240;
  const height = ratio >= 1 ? 240 : Math.round(240 / ratio);
  const color = /^#[0-9a-f]{6}$/i.test(meta.dominantColor ?? "") ? meta.dominantColor : "#778397";
  const figures = {
    avatar: '<circle cx="120" cy="81" r="33"/><path d="M43 207a77 77 0 0 1 154 0Z"/>',
    portrait: '<circle cx="120" cy="44" r="23"/><path d="M82 82h76l19 73-22 8-10-40 13 96h-29l-9-55-9 55H82l13-96-10 40-22-8Z"/>',
    background: '<circle cx="171" cy="64" r="22"/><path d="m0 202 63-91 42 57 31-34 104 68v38H0Z"/>',
    texture: '<rect width="240" height="240" fill="url(#tile)"/>',
    ornament: '<path d="M18 120 72 93l48-39 48 39 54 27-54 27-48 39-48-39Zm69 0 33 29 33-29-33-29Z" fill-rule="evenodd"/>',
  };
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
    (meta.transparent ? "" : '<rect width="100%" height="100%" fill="' + color + '" opacity=".17"/>') +
    '<defs><pattern id="tile" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="3" fill="' + color +
    '"/></pattern></defs><svg width="100%" height="100%" viewBox="0 0 240 240" preserveAspectRatio="' +
    (meta.role === "texture" || meta.role === "background" ? "none" : "xMidYMid meet") + '" fill="' + color +
    '">' + (figures[meta.role] ?? figures.ornament) + "</svg></svg>";
}

function rasterDetails(bytes: Uint8Array): { mime: string; width: number; height: number } | undefined {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 137 && text(1, 4) === "PNG" &&
      text(4, 8) === "\r\n\u001a\n" && text(12, 16) === "IHDR") {
    return { mime: "image/png", width: data.getUint32(16), height: data.getUint32(20) };
  }
  if (bytes.length >= 10 && ["GIF87a", "GIF89a"].includes(text(0, 6))) {
    return { mime: "image/gif", width: data.getUint16(6, true), height: data.getUint16(8, true) };
  }
  if (bytes.length >= 30 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") {
    if (text(12, 16) === "VP8X") {
      const dimension = (offset: number) => 1 + data.getUint16(offset, true) + bytes[offset + 2] * 65536;
      return { mime: "image/webp", width: dimension(24), height: dimension(27) };
    }
    if (text(12, 16) === "VP8L" && bytes[20] === 0x2f) {
      const flags = data.getUint32(21, true);
      return { mime: "image/webp", width: 1 + (flags & 0x3fff), height: 1 + ((flags >>> 14) & 0x3fff) };
    }
    if (text(12, 16) === "VP8 " && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      return { mime: "image/webp", width: data.getUint16(26, true) & 0x3fff, height: data.getUint16(28, true) & 0x3fff };
    }
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  for (let offset = 2; offset + 9 <= bytes.length && bytes[offset] === 0xff;) {
    while (bytes[offset] === 0xff) offset++;
    const type = bytes[offset];
    if (type === 0xda || type === 0xd9 || offset + 8 >= bytes.length) break;
    const span = data.getUint16(offset + 1);
    if (span < 2 || offset + 1 + span > bytes.length) break;
    if (type >= 0xc0 && type <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(type) && span >= 8) {
      return { mime: "image/jpeg", width: data.getUint16(offset + 6), height: data.getUint16(offset + 4) };
    }
    offset += 1 + span;
  }
}

export async function loadArtImage(value: string, signal: AbortSignal): Promise<Blob> {
  const url = validateArtUrl(value);
  if (!url) throw new Error("请先填写图床链接。");
  let bytes: Uint8Array<ArrayBuffer>;
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    bytes = new Uint8Array(await invoke<ArrayBuffer>("load_remote_asset_image", { url }));
  } else {
    const host = new URL(url).hostname;
    if (!ipv4.test(host) && !host.startsWith("[")) {
      throw new Error("浏览器版只能安全预览直接指向公共 IP 的 HTTPS 图片。域名链接请在桌面版预览。");
    }
    const response = await fetch(url, { mode: "cors", redirect: "error", credentials: "omit",
      referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
      await response.body?.cancel();
      throw new Error("图床请求失败或图片超过 8 MiB。");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        length += chunk.byteLength;
        if (length > MAX_IMAGE_BYTES) throw new Error("图床图片超过 8 MiB。");
        chunks.push(chunk);
      }
    } finally { await reader.cancel(); }
    bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  }
  signal.throwIfAborted();
  const raster = rasterDetails(bytes);
  if (!raster || bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("图床未返回可预览的 PNG、JPEG、GIF 或 WebP 位图。");
  if (!raster.width || !raster.height || raster.width > 8192 || raster.height > 8192 ||
      raster.width * raster.height > 24_000_000) throw new Error("图床图片的像素尺寸超过预览限制。");
  return new Blob([bytes], { type: raster.mime });
}
