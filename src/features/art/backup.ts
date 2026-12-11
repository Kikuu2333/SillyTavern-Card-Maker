import { genId } from "../../utils/id";
import {
  ASSET_SCHEMA, artContentRefs, collectArtFolders, currentRevision, hashArtBytes,
  MAX_LIBRARY_BYTES, MAX_REVISIONS, type ArtAsset, type ArtFolder, type ArtRevision, type ArtUse, type BeautificationStore,
} from "./model";
import { type artRepository, validateArtStore } from "./storage";
import { deriveSvg } from "./svg";

export const ART_BACKUP_EXT = "stcm-art.json";
export const MAX_BACKUP_BYTES = 200 * 1024 ** 2;
const FORMAT = "stcm-art-assets";
function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 24_576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 24_576))));
  }
  return parts.join("");
}
function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const native = (Uint8Array as Uint8ArrayConstructor & {
    fromBase64?: (input: string, options: { lastChunkHandling: "strict" }) => Uint8Array<ArrayBuffer>;
  }).fromBase64;
  if (native) return native(value, { lastChunkHandling: "strict" });
  const result = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (toBase64(result) !== value) throw new Error("Base64 校验失败。");
  return result;
}
export type ArtBackupScope = { kind: "all" } | { kind: "selection"; ids: string[] } | { kind: "folder"; id: string };
export type RestoreChoice = "keep" | "copy" | "update";
type ReadBlob = typeof artRepository.readBlob;
type Backup = { store: BeautificationStore; blobs: Map<string, Blob> };

export async function makeArtBackup(store: BeautificationStore, scope: ArtBackupScope, getBlob: ReadBlob, history: "all" | "referenced" = "all"): Promise<Blob> {
  const folderIds = scope.kind === "folder" ? collectArtFolders(store.folders, scope.id) : new Set<string>();
  const ids = new Set(scope.kind === "selection" ? scope.ids : []);
  const assetsInScope = store.assets.filter((asset) => scope.kind === "all" || (scope.kind === "selection"
    ? ids.has(asset.id) : asset.meta.folderId && folderIds.has(asset.meta.folderId)));
  const pinned = new Map<string, Set<number>>();
  for (const use of store.uses) if (use.asset.revision !== undefined) {
    const versions = pinned.get(use.asset.id) ?? new Set<number>();
    versions.add(use.asset.revision);
    pinned.set(use.asset.id, versions);
  }
  const assets = history === "all" ? assetsInScope : assetsInScope.map((asset) => ({
    ...asset, revisions: asset.revisions.filter(({ number }) => number === asset.current || pinned.get(asset.id)?.has(number)),
  }));
  const byFolder = new Map(store.folders.map((folder) => [folder.id, folder]));
  for (const start of [...folderIds, ...assets.flatMap((asset) => asset.meta.folderId ? [asset.meta.folderId] : [])]) {
    for (let folder = byFolder.get(start); folder; folder = folder.parentId ? byFolder.get(folder.parentId) : undefined) {
      folderIds.add(folder.id);
    }
  }
  const included = new Set(assets.map(({ id }) => id));
  const selected: BeautificationStore = {
    schemaVersion: ASSET_SCHEMA, generation: 0, assets,
    folders: store.folders.filter(({ id }) => scope.kind === "all" || folderIds.has(id)),
    uses: store.uses.filter(({ asset }) => included.has(asset.id)),
  };
  const roots = scope.kind === "selection" ? { kind: scope.kind, ids: [...included] } : scope;
  const parts: BlobPart[] = ['{"format":' + JSON.stringify(FORMAT) + ',"schemaVersion":' + ASSET_SCHEMA +
    ',"createdAt":' + Date.now() + ',"scope":' + JSON.stringify(roots) + ',"store":' + JSON.stringify(selected) + ',"contents":['];
  let separator = "";
  for (const [hash, size] of artContentRefs(selected)) {
    const blob = await getBlob(hash, size, true);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    parts.push(separator + '{"hash":"' + hash + '","base64":"' + toBase64(bytes) + '"}');
    separator = ",";
  }
  parts.push("]}");
  const file = new Blob(parts, { type: "application/json" });
  if (file.size > MAX_BACKUP_BYTES) throw new Error("资产备份超出 200 MiB 限制。请分批备份。");
  return file;
}

export async function readArtBackup(file: Blob): Promise<Backup> {
  if (!file.size || file.size > MAX_BACKUP_BYTES) throw new Error("素材备份须小于 200 MiB。");
  let document;
  try { document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())); }
  catch { throw new Error("备份不是有效的 UTF-8 JSON。"); }
  if (!document || document.format !== FORMAT || document.schemaVersion !== ASSET_SCHEMA) {
    throw new Error("备份格式或 schemaVersion 不受支持。");
  }
  const { store, contents } = document;
  validateArtStore(store);
  const expected = artContentRefs(store);
  if (!Array.isArray(contents) || contents.length !== expected.size || contents.length > MAX_REVISIONS) {
    throw new Error("备份内容清单不完整。");
  }
  const blobs = new Map<string, Blob>();
  const technical = new Map<string, ReturnType<typeof deriveSvg>["info"]>();
  let total = 0;
  for (const item of contents) {
    const hash = item?.hash;
    const size = expected.get(hash);
    if (!size || blobs.has(hash) || typeof item.base64 !== "string" ||
        item.base64.length !== Math.ceil(size / 3) * 4) throw new Error("备份中存在多余、重复或缺失的原始内容。");
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = fromBase64(item.base64); }
    catch { throw new Error("备份的 SVG 内容编码损坏。"); }
    total += bytes.byteLength;
    if (total > MAX_LIBRARY_BYTES || bytes.byteLength !== size || await hashArtBytes(bytes) !== hash) {
      throw new Error("备份中 SVG 内容的尺寸或 SHA-256 校验失败。");
    }
    technical.set(hash, deriveSvg(bytes).info);
    blobs.set(hash, new Blob([bytes], { type: "image/svg+xml" }));
  }
  const checked: BeautificationStore = {
    ...store, assets: store.assets.map((asset) => ({ ...asset,
      revisions: asset.revisions.map((revision) => revision.source.type === "svg"
        ? { ...revision, source: { ...revision.source, info: { ...revision.source.info, ...technical.get(revision.source.hash)! } } }
        : revision),
    })),
  };
  return { store: checked, blobs };
}

function same(left: unknown, right: unknown, depth = 0): boolean {
  if (left === right) return true;
  if (depth > 32 || !left || !right || typeof left !== "object" || typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const a = Object.entries(left).filter(([, value]) => value !== undefined);
  const b = new Map(Object.entries(right).filter(([, value]) => value !== undefined));
  return a.length === b.size && a.every(([key, value]) => b.has(key) && same(value, b.get(key), depth + 1));
}

function sameRevision(left: ArtRevision, right: ArtRevision) {
  return same(left, right);
}

function sameAsset(a: ArtAsset, b: ArtAsset) {
  return same(a, b);
}

export function analyzeArtBackup(base: BeautificationStore, backup: Backup) {
  const assets = new Map(base.assets.map((asset) => [asset.id, asset]));
  const folders = new Map(base.folders.map((folder) => [folder.id, folder]));
  const hashes = artContentRefs(base);
  const conflicts: string[] = [];
  let sameAssets = 0;
  let duplicateContents = 0;
  for (const asset of backup.store.assets) {
    const previous = assets.get(asset.id);
    if (!previous) {
      const { source } = currentRevision(asset);
      if (source.type === "svg" && hashes.has(source.hash)) duplicateContents++;
      continue;
    }
    if (sameAsset(previous, asset)) { sameAssets++; continue; }
    const revisions = new Map(previous.revisions.map((item) => [item.number, item]));
    const versions = asset.revisions.filter((item) => revisions.has(item.number) && !sameRevision(item, revisions.get(item.number)!));
    const owners = base.uses.filter((use) => use.asset.id === asset.id && use.asset.revision === undefined);
    conflicts.push("素材 " + asset.meta.name + (versions.length ? " · 冲突修订 " + versions.map((item) => item.number).join("、") : "") +
      (owners.length ? " · 跟随引用 " + owners.map((use) => use.owner.label || use.owner.id).join("、") : ""));
  }
  for (const folder of backup.store.folders) {
    const previous = folders.get(folder.id);
    if (previous && !same(previous, folder)) conflicts.push("文件夹 " + folder.name + " · ID 已占用");
    else if (!previous && base.folders.some((item) => item.parentId === folder.parentId &&
      item.name.normalize("NFC").toLowerCase() === folder.name.normalize("NFC").toLowerCase())) {
      conflicts.push("文件夹 " + folder.name + " · 同级同名，将复用现有目录");
    }
  }
  const uses = new Map(base.uses.map((use) => [use.id, use]));
  for (const use of backup.store.uses) {
    if (uses.has(use.id) && !same(uses.get(use.id), use)) conflicts.push("引用 " + (use.owner.label || use.owner.id) + " · ID 已占用");
  }
  return { sameAssets, duplicateContents, conflicts };
}

export function planArtRestore(base: BeautificationStore, backup: Backup, choice: RestoreChoice) {
  const assets = new Map(base.assets.map((asset) => [asset.id, asset]));
  const folders = new Map(base.folders.map((folder) => [folder.id, folder]));
  const incomingFolders = new Map(backup.store.folders.map((folder) => [folder.id, folder]));
  const folderMap = new Map<string, string>();
  const notes: string[] = [];
  const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

  function placeFolder(folder: ArtFolder): string {
    const mapped = folderMap.get(folder.id);
    if (mapped) return mapped;
    const parentId = folder.parentId === null ? null : placeFolder(incomingFolders.get(folder.parentId)!);
    const match = folders.get(folder.id);
    const sameName = [...folders.values()].find((item) => item.parentId === parentId && nameKey(item.name) === nameKey(folder.name));
    let result: string;
    if (sameName) result = sameName.id;
    else if (match && choice === "keep") result = match.id;
    else {
      result = match ? genId() : folder.id;
      folders.set(result, { ...folder, id: result, parentId });
    }
    folderMap.set(folder.id, result);
    return result;
  }

  for (const folder of backup.store.folders) placeFolder(folder);
  const assetMap = new Map<string, { id: string; revisions: Map<number, number>; skipped?: boolean }>();
  for (const item of backup.store.assets) {
    const incoming = item.meta.folderId
      ? { ...item, meta: { ...item.meta, folderId: folderMap.get(item.meta.folderId)! } }
      : item;
    const match = assets.get(item.id);
    const revisions = new Map(item.revisions.map(({ number }) => [number, number]));
    if (!match || sameAsset(match, incoming)) {
      if (!match) assets.set(item.id, incoming);
      assetMap.set(item.id, { id: item.id, revisions });
    } else if (choice === "keep") {
      assetMap.set(item.id, { id: item.id, revisions, skipped: true });
      notes.push("保留现有素材 " + match.meta.name + "，跳过备份中对应的冲突素材和关联。");
    } else if (choice === "copy" || currentRevision(match).source.type !== currentRevision(item).source.type) {
      const id = genId();
      assets.set(id, { ...incoming, id });
      assetMap.set(item.id, { id, revisions });
      if (choice === "update") notes.push("素材类型冲突，作为副本导入 " + item.meta.name + "。");
    } else {
      const merged = [...match.revisions];
      const existing = new Map(merged.map((revision) => [revision.number, revision]));
      let current = match.current;
      for (const revision of incoming.revisions) {
        const existingRevision = existing.get(revision.number);
        if (revision.number !== incoming.current && existingRevision && sameRevision(existingRevision, revision)) continue;
        revisions.set(revision.number, ++current);
        merged.push({ ...revision, number: current });
      }
      assets.set(item.id, { ...match, current, revisions: merged, meta: incoming.meta });
      assetMap.set(item.id, { id: item.id, revisions });
    }
  }
  const uses = new Map(base.uses.map((use) => [use.id, use]));
  for (const use of backup.store.uses) {
    const target = assetMap.get(use.asset.id)!;
    if (target.skipped) continue;
    const mapped: ArtUse = { ...use, asset: { ...use.asset, id: target.id,
      revision: use.asset.revision === undefined ? undefined : target.revisions.get(use.asset.revision)! } };
    const previous = uses.get(use.id);
    if (previous && same(previous, mapped)) continue;
    const id = previous ? genId() : use.id;
    uses.set(id, { ...mapped, id });
  }
  const store = { ...backup.store, ...base, assets: [...assets.values()], folders: [...folders.values()], uses: [...uses.values()] };
  validateArtStore(store);
  const contents = artContentRefs(store);
  return { store, blobs: new Map([...backup.blobs].filter(([hash]) => contents.has(hash))), notes };
}
