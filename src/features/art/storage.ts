import {
  ART_ROLES, ASSET_SCHEMA, artContentRefs, emptyArtStore, hashArtBytes, MAX_ASSETS, MAX_LIBRARY_BYTES,
  MAX_REVISIONS, MAX_SVG_BYTES, type BeautificationStore,
} from "./model";
import { validateArtUrl } from "./remote";

const DB = "stcm.art";
const CATALOG = "catalog";
const CONTENT = "content";
const CURRENT = "current";
const RECOVERY = "recovery";
export const validArtHash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function shape(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("素材记录结构无效。");
}
const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
const id = (value: unknown) => typeof value === "string" && /^[\w.-]{1,128}$/.test(value);
const list = (value: unknown, max: number): value is unknown[] => Array.isArray(value) && value.length <= max;
const textList = (value: unknown, size: number, max: number) => list(value, size) && value.every((item) => text(item, max));
const integer = (value: unknown, min = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const owners = ["project", "regex", "regex-group", "greeting", "character", "preset"];

export function validateArtStore(value: unknown): asserts value is BeautificationStore {
  shape(value);
  if (value.schemaVersion !== ASSET_SCHEMA) throw new Error("此美术资产库的 schemaVersion 当前无法读取。");
  if (!integer(value.generation) || !list(value.assets, MAX_ASSETS) || !list(value.folders, 3000) || !list(value.uses, 40_000)) {
    throw new Error("资产目录结构无效或超出容量限制。");
  }
  const folders = new Map<unknown, unknown>();
  for (const folder of value.folders) {
    shape(folder);
    if (!id(folder.id) || folders.has(folder.id) || !text(folder.name, 120) || !String(folder.name).trim() ||
        (folder.parentId !== null && !id(folder.parentId))) throw new Error("文件夹结构无效或存在重复 ID。");
    folders.set(folder.id, folder.parentId);
  }
  const siblings = new Set<string>();
  for (const folder of value.folders) {
    shape(folder);
    const key = String(folder.parentId ?? "/") + "/" + String(folder.name).normalize("NFC").toLowerCase();
    if (siblings.has(key)) throw new Error("同一位置存在同名文件夹。");
    siblings.add(key);
    let at = folder.id;
    const seen = new Set<unknown>();
    while (at !== null) {
      if (!folders.has(at) || seen.has(at) || seen.size >= 32) throw new Error("文件夹父级缺失、循环或嵌套超过 32 层。");
      seen.add(at);
      at = folders.get(at);
    }
  }

  const revisions = new Map<unknown, Set<number>>();
  let revisionCount = 0;
  for (const asset of value.assets) {
    shape(asset);
    const { meta } = asset;
    shape(meta);
    if (!id(asset.id) || revisions.has(asset.id) || !integer(asset.current, 1) ||
        !list(asset.revisions, MAX_REVISIONS) || !asset.revisions.length ||
        !text(meta.name, 160) || !String(meta.name).trim() || !text(meta.description, 8000) ||
        !text(meta.category, 120) || !textList(meta.tags, 48, 80) || !text(meta.usage, 2000) ||
        !text(meta.direction, 2000) || typeof meta.role !== "string" || !Object.prototype.hasOwnProperty.call(ART_ROLES, meta.role) ||
        (meta.folderId !== null && !folders.has(meta.folderId)) ||
        (meta.aspectRatio !== undefined && (!positive(meta.aspectRatio) || meta.aspectRatio < 0.1 || meta.aspectRatio > 10)) ||
        (meta.dominantColor !== undefined && (typeof meta.dominantColor !== "string" || !/^#[a-f0-9]{6}$/i.test(meta.dominantColor))) ||
        (meta.transparent !== undefined && typeof meta.transparent !== "boolean")) throw new Error("素材或元数据格式无效。");
    revisionCount += asset.revisions.length;
    if (revisionCount > MAX_REVISIONS) throw new Error("素材修订总数超过限制。");
    const numbers = new Set<number>();
    revisions.set(asset.id, numbers);
    let last = 0;
    let type: unknown;
    for (const revision of asset.revisions) {
      shape(revision);
      shape(revision.source);
      if (!integer(revision.number, last + 1) || !integer(revision.at) || revision.at > 8.64e15 || !text(revision.label, 120) ||
          (type !== undefined && revision.source.type !== type)) throw new Error("素材修订顺序或类型无效。");
      last = revision.number;
      type = revision.source.type;
      numbers.add(last);
      const source = revision.source;
      if (type === "svg") {
        shape(source.info);
        const info = source.info;
        if (!validArtHash(source.hash) || !integer(source.bytes, 1) || source.bytes > MAX_SVG_BYTES ||
           !textList(info.features, 40, 60) || !textList(info.colors, 30, 250) ||
           !textList(info.variables, 64, 60) || !textList(info.diagnostics, 64, 300) ||
           !list(info.palette, 3) || !info.palette.every((item) => ["fixed", "currentColor", "variables"].includes(String(item))) ||
           (info.width !== undefined && !text(info.width, 200)) || (info.height !== undefined && !text(info.height, 200)) ||
           (info.aspectRatio !== undefined && !positive(info.aspectRatio)) ||
           (info.viewBox !== undefined && (!Array.isArray(info.viewBox) || info.viewBox.length !== 4 ||
             !info.viewBox.every((n) => typeof n === "number" && Number.isFinite(n)) ||
             !positive(info.viewBox[2]) || !positive(info.viewBox[3])))) throw new Error("SVG 修订清单无效。");
      } else if (type !== "remote-image" ||
          (source.url !== null && (typeof source.url !== "string" || validateArtUrl(source.url) !== source.url))) {
        throw new Error("图床修订清单无效。");
      }
    }
    if (asset.current !== last) throw new Error("素材的当前修订缺失。");
  }

  const useIds = new Set<unknown>();
  for (const use of value.uses) {
    shape(use);
    shape(use.owner);
    shape(use.asset);
    const target = revisions.get(use.asset.id);
    if (!id(use.id) || useIds.has(use.id) || !id(use.owner.id) || !owners.includes(String(use.owner.kind)) ||
       (use.owner.label !== undefined && !text(use.owner.label, 160)) || (use.elementId !== undefined && !id(use.elementId)) ||
       !target || (use.asset.revision !== undefined && (!integer(use.asset.revision, 1) || !target.has(use.asset.revision)))) {
      throw new Error("素材引用重复、类型无效或缺少指定修订。");
    }
    useIds.add(use.id);
  }
  let total = 0;
  for (const size of artContentRefs(value as unknown as BeautificationStore).values()) total += size;
  if (total > MAX_LIBRARY_BYTES) throw new Error("资产库原始内容超过 128 MiB。请先备份并整理内容。");
}

function request<T>(item: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    item.onsuccess = () => resolve(item.result);
    item.onerror = () => reject(item.error);
  });
}

function complete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("资产事务未提交。"));
  });
}

export function createArtRepository(name = DB) {
  let opening: Promise<IDBDatabase> | undefined;
  function database() {
    if (!opening) {
      opening = new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name, 1);
        let blocked = false;
        open.onupgradeneeded = () => {
          open.result.createObjectStore(CATALOG);
          open.result.createObjectStore(CONTENT);
        };
        open.onerror = () => reject(open.error);
        open.onblocked = () => {
          blocked = true;
          reject(new Error("其他窗口占用了美术资产库。请关闭对应窗口后重试。"));
        };
        open.onsuccess = () => {
          const db = open.result;
          if (blocked) { db.close(); return; }
          db.onversionchange = () => { db.close(); opening = undefined; };
          resolve(db);
        };
      }).catch((error) => { opening = undefined; throw error; });
    }
    return opening;
  }

  async function load() {
    const db = await database();
    const tx = db.transaction([CATALOG, CONTENT]);
    const catalog = tx.objectStore(CATALOG);
    const [raw, saved, keys] = await Promise.all([
      request(catalog.get(CURRENT)), request(catalog.get(RECOVERY)), request(tx.objectStore(CONTENT).getAllKeys()),
    ]);
    const current = raw === undefined && saved === undefined && keys.length === 0 ? emptyArtStore() : raw;
    validateArtStore(current);
    const hashes = new Set(keys);
    for (const store of [current, saved]) {
      if (store === undefined) continue;
      validateArtStore(store);
      if ([...artContentRefs(store).keys()].some((hash) => !hashes.has(hash))) {
        throw new Error("资产库缺少原始 SVG。写入已停止，请保留当前储存并使用已验证的备份恢复。");
      }
    }
    return { store: current, recoveryAvailable: saved !== undefined };
  }

  async function readBlob(hash: string, expectedSize: number, verify = false): Promise<Blob> {
    const db = await database();
    const blob: unknown = await request(db.transaction(CONTENT).objectStore(CONTENT).get(hash));
    if (!(blob instanceof Blob) || blob.size !== expectedSize ||
       (verify && await hashArtBytes(new Uint8Array(await blob.arrayBuffer())) !== hash)) {
      throw new Error("SVG 原件缺失、尺寸异常或哈希无法验证。");
    }
    return blob;
  }

  async function commit(base: BeautificationStore, next: BeautificationStore, blobs = new Map<string, Blob>(),
    mode: "edit" | "checkpoint" | "rollback" = "edit") {
    const result = { ...next, generation: base.generation + 1 };
    validateArtStore(result);
    const needed = artContentRefs(result);
    const before = artContentRefs(base);
    for (const [hash, blob] of blobs) {
      if (!needed.has(hash) || needed.get(hash) !== blob.size ||
          await hashArtBytes(new Uint8Array(await blob.arrayBuffer())) !== hash) throw new Error("待保存的 SVG 哈希或尺寸不匹配。");
    }

    const db = await database();
    const tx = db.transaction([CATALOG, CONTENT], "readwrite", { durability: "strict" });
    const completion = complete(tx);
    void completion.catch(() => undefined);
    const catalog = tx.objectStore(CATALOG);
    const contents = tx.objectStore(CONTENT);
    try {
      const [raw, saved] = await Promise.all([request(catalog.get(CURRENT)), request(catalog.get(RECOVERY))]);
      if (raw !== undefined) validateArtStore(raw);
      if (saved !== undefined) validateArtStore(saved);
      if ((raw?.generation ?? 0) !== base.generation) throw new Error("资产库已在其他窗口更新，请重新读取后再操作。");
      const savedRefs = saved ? artContentRefs(saved) : new Map<string, number>();
      if (mode === "rollback" && (!saved || JSON.stringify(saved) !== JSON.stringify(next))) {
        throw new Error("恢复点发生变化，请重新读取。");
      }
      const keep = mode === "edit" ? savedRefs : before;
      for (const [hash, size] of needed) {
        if (before.has(hash) || savedRefs.has(hash)) {
          if ((before.get(hash) ?? savedRefs.get(hash)) !== size) throw new Error("SVG 内容尺寸冲突。");
          continue;
        }
        const blob = blobs.get(hash);
        if (!blob) throw new Error("待保存的目录缺少 SVG 原件。");
        contents.put(blob, hash);
      }
      for (const hash of new Set([...before.keys(), ...savedRefs.keys()])) {
        if (!needed.has(hash) && !keep.has(hash)) contents.delete(hash);
      }
      if (mode !== "edit") catalog.put(base, RECOVERY);
      catalog.put(result, CURRENT);
      await completion;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* Already completed or aborted. */ }
      await completion.catch(() => undefined);
      throw error;
    }
  }

  async function rollback(base: BeautificationStore) {
    const db = await database();
    const saved = await request(db.transaction(CATALOG).objectStore(CATALOG).get(RECOVERY));
    validateArtStore(saved);
    return commit(base, saved, new Map(), "rollback");
  }

  return { load, commit, readBlob, rollback, async close() { (await opening)?.close(); opening = undefined; } };
}

export const artRepository = createArtRepository();
