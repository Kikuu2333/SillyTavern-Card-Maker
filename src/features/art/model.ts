import { genId } from "../../utils/id";

export const ASSET_SCHEMA = 1;
export const MAX_SVG_BYTES = 2 * 1024 ** 2;
export const MAX_LIBRARY_BYTES = 128 * 1024 ** 2;
export const MAX_ASSETS = 5000;
export const MAX_REVISIONS = 30_000;
const RECENT_REVISIONS = 12;
export const ART_ROLES = {
  avatar: "角色头像", portrait: "人物立绘", background: "背景图片", texture: "材质贴图", ornament: "装饰图案",
} as const;

export type ArtRole = keyof typeof ART_ROLES;
export interface ArtMeta {
  name: string;
  description: string;
  folderId: string | null;
  tags: string[];
  category: string;
  role: ArtRole;
  aspectRatio?: number;
  dominantColor?: string;
  transparent?: boolean;
  usage: string;
  direction: string;
}
export interface SvgInfo {
  viewBox?: [number, number, number, number];
  width?: string;
  height?: string;
  aspectRatio?: number;
  features: string[];
  colors: string[];
  palette: Array<"fixed" | "currentColor" | "variables">;
  variables: string[];
  diagnostics: string[];
}
export type ArtSource = { type: "svg"; hash: string; bytes: number; info: SvgInfo } |
  { type: "remote-image"; url: string | null };
export interface ArtRevision { number: number; at: number; label: string; source: ArtSource }
export interface ArtAsset { id: string; meta: ArtMeta; current: number; revisions: ArtRevision[] }
export interface ArtFolder { id: string; parentId: string | null; name: string }
export type RevisionRef = { id: string; revision?: number };
export type ArtOwnerKind = "project" | "regex" | "regex-group" | "greeting" | "character" | "preset";
export interface ArtUse {
  id: string;
  owner: { kind: ArtOwnerKind; id: string; label?: string };
  asset: RevisionRef;
  elementId?: string;
}
export interface BeautificationStore {
  schemaVersion: typeof ASSET_SCHEMA;
  generation: number;
  assets: ArtAsset[];
  folders: ArtFolder[];
  uses: ArtUse[];
}

export const emptyArtStore = (): BeautificationStore => ({
  schemaVersion: ASSET_SCHEMA, generation: 0, assets: [], folders: [], uses: [],
});
export const newArtMeta = (name: string, folderId: string | null = null): ArtMeta => ({
  name, folderId, description: "", tags: [], role: "ornament", category: "", usage: "", direction: "",
});
export const currentRevision = (asset: ArtAsset) => asset.revisions[asset.revisions.length - 1];
export const reverseArtUses = (store: BeautificationStore, id: string) => store.uses.filter((use) => use.asset.id === id);
export function resolveArtRevision(store: BeautificationStore, ref: RevisionRef) {
  const asset = store.assets.find(({ id }) => id === ref.id);
  if (!asset) return undefined;
  const revision = ref.revision === undefined ? currentRevision(asset) : asset.revisions.find(({ number }) => number === ref.revision);
  return revision ? { asset, revision } : undefined;
}

export function newArtAsset(meta: ArtMeta, source: ArtSource, label = "导入"): ArtAsset {
  return { id: genId(), meta, current: 1, revisions: [{ number: 1, at: Date.now(), label, source }] };
}

export function saveArtRevision(store: BeautificationStore, id: string, source: ArtSource, label: string): BeautificationStore {
  const original = resolveArtRevision(store, { id });
  if (!original || original.revision.source.type !== source.type) throw new Error("找不到素材或素材类型已改变。");
  const fixed = new Set(reverseArtUses(store, id).flatMap(({ asset }) => asset.revision === undefined ? [] : [asset.revision]));
  const current = original.asset.current + 1;
  const revisions = [...original.asset.revisions, { number: current, at: Date.now(), label, source }];
  return { ...store, assets: store.assets.map((asset) => asset.id === id ? {
    ...asset, current, revisions: revisions.filter((revision, index) => fixed.has(revision.number) || index >= revisions.length - RECENT_REVISIONS),
  } : asset) };
}

export function deleteArtRevision(store: BeautificationStore, id: string, number: number): BeautificationStore {
  const asset = store.assets.find((item) => item.id === id);
  if (!asset || asset.current === number || reverseArtUses(store, id).some((use) => use.asset.revision === number)) {
    throw new Error("当前或已固定引用的修订不能删除。请先更改相关引用。");
  }
  return { ...store, assets: store.assets.map((item) => item === asset ?
    { ...item, revisions: item.revisions.filter((revision) => revision.number !== number) } : item) };
}

export function deleteArtAssets(store: BeautificationStore, ids: Set<string>): BeautificationStore {
  const blocking = store.uses.filter((use) => ids.has(use.asset.id));
  if (blocking.length) throw new Error("所选素材仍有引用。请先处理：" + blocking.map((use) => use.owner.label || use.owner.id).join("、"));
  return { ...store, assets: store.assets.filter((asset) => !ids.has(asset.id)) };
}

export function collectArtFolders(folders: ArtFolder[], id: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (folder.parentId) {
      const siblings = children.get(folder.parentId) ?? [];
      siblings.push(folder.id);
      children.set(folder.parentId, siblings);
    }
  }
  const found = new Set<string>();
  const pending = [id];
  for (const next of pending) {
    if (found.has(next)) continue;
    found.add(next);
    pending.push(...children.get(next) ?? []);
  }
  return found;
}

export function folderPath(folders: ArtFolder[], id: string | null) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  for (let folder = id && byId.get(id); folder; folder = folder.parentId && byId.get(folder.parentId)) {
    if (names.length >= 32) break;
    names.unshift(folder.name);
  }
  return names.join(" / ");
}

export function deleteArtFolder(store: BeautificationStore, folder: ArtFolder): BeautificationStore {
  return { ...store, folders: store.folders.filter(({ id }) => id !== folder.id).map((item) =>
    item.parentId === folder.id ? { ...item, parentId: folder.parentId } : item),
    assets: store.assets.map((asset) => asset.meta.folderId === folder.id ?
      { ...asset, meta: { ...asset.meta, folderId: folder.parentId } } : asset),
  };
}

export function artAiCatalog(store: BeautificationStore) {
  return store.assets.map((asset) => {
    const { name, description, category, tags, role, aspectRatio, dominantColor, transparent, usage, direction } = asset.meta;
    const revision = currentRevision(asset);
    const info = revision.source.type === "svg" ? revision.source.info : undefined;
    return { id: asset.id, revision: revision.number, type: revision.source.type, name, description, category, role, tags,
      aspectRatio: aspectRatio ?? info?.aspectRatio, dominantColor, colors: info?.colors, palette: info?.palette,
      variables: info?.variables, transparent, usage, direction };
  });
}

export function artContentRefs(store: BeautificationStore): Map<string, number> {
  const refs = new Map<string, number>();
  for (const asset of store.assets) for (const { source } of asset.revisions) {
    if (source.type !== "svg") continue;
    if (refs.has(source.hash) && refs.get(source.hash) !== source.bytes) throw new Error("相同摘要对应不同内容尺寸。");
    refs.set(source.hash, source.bytes);
  }
  return refs;
}

export async function hashArtBytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
