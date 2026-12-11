import { chooseBatchTarget, safeStem, writeBatchFiles, type BatchFile } from "../../utils/batchExport";
import { exportBinaryFile, isTauri } from "../../utils/fileio";
import { currentRevision, type ArtAsset, type ArtRevision } from "./model";
import { artRepository } from "./storage";

export async function saveArtFile(filename: string, file: Blob, extension: string) {
  if (isTauri()) return exportBinaryFile(filename, new Uint8Array(await file.arrayBuffer()), false, [extension]);
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

const table = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
function checksum(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** ZIP store entries, bounded by the asset catalog. Keep file names UTF-8 and originals byte-for-byte. */
async function zipArtFiles(files: readonly BatchFile[]) {
  const local: BlobPart[] = [], central: BlobPart[] = [];
  let offset = 0, directoryBytes = 0, count = 0;
  const taken = new Set<string>();
  const report = await writeBatchFiles(files, {
    async exists(filename) { return taken.has(filename); },
    async writeNew(filename, contents) {
      if (taken.has(filename)) throw new Error("导出文件重名。");
      taken.add(filename);
      const name = new TextEncoder().encode(filename);
      const bytes = typeof contents === "string" ? new TextEncoder().encode(contents) : Uint8Array.from(contents);
      const crc = checksum(bytes);
      const header = new Uint8Array(30);
      const directory = new Uint8Array(46);
      const file = new DataView(header.buffer), entry = new DataView(directory.buffer);
      file.setUint32(0, 0x04034b50, true);
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      for (const [view, shift] of [[file, 0], [entry, 2]] as const) {
        view.setUint16(4 + shift, 20, true);
        view.setUint16(6 + shift, 0x0800, true);
        view.setUint16(12 + shift, 33, true);
        view.setUint32(14 + shift, crc, true);
        view.setUint32(18 + shift, bytes.byteLength, true);
        view.setUint32(22 + shift, bytes.byteLength, true);
        view.setUint16(26 + shift, name.byteLength, true);
      }
      entry.setUint32(42, offset, true);
      local.push(header, name, bytes);
      central.push(directory, name);
      offset += header.byteLength + name.byteLength + bytes.byteLength;
      directoryBytes += directory.byteLength + name.byteLength;
      count++;
    },
  });

  const trailer = new Uint8Array(22);
  const footer = new DataView(trailer.buffer);
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, count, true);
  footer.setUint16(10, count, true);
  footer.setUint32(12, directoryBytes, true);
  footer.setUint32(16, offset, true);
  if (count) await saveArtFile("art-assets.zip", new Blob([...local, ...central, trailer], { type: "application/zip" }), "zip");
  return report;
}

function exportEntry(asset: ArtAsset, revision: ArtRevision): BatchFile {
  const { source } = revision;
  return { name: asset.meta.name, fallback: "asset", extension: source.type === "svg" ? "svg" : "json",
    contents: async () => ({ data: source.type === "svg"
      ? new Uint8Array(await (await artRepository.readBlob(source.hash, source.bytes, true)).arrayBuffer())
      : JSON.stringify({ ...asset.meta, url: source.url }, null, 2),
    }),
  };
}
export async function exportOneArtAsset(asset: ArtAsset, revision = currentRevision(asset)) {
  const file = exportEntry(asset, revision);
  const { data } = await file.contents();
  return saveArtFile(safeStem(file.name, file.fallback) + "." + file.extension,
    new Blob([typeof data === "string" ? data : Uint8Array.from(data)], { type: file.extension === "svg" ? "image/svg+xml" : "application/json" }), file.extension);
}
export async function exportManyArtAssets(assets: ArtAsset[]) {
  const files = assets.map((asset) => exportEntry(asset, currentRevision(asset)));
  if (!isTauri()) return zipArtFiles(files);
  const target = await chooseBatchTarget();
  return target ? writeBatchFiles(files, target) : [];
}
