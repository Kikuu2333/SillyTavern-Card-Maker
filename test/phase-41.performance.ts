import { artContentRefs, currentRevision, newArtAsset, newArtMeta, saveArtRevision } from "../src/features/art/model";
import { artRepository, createArtRepository } from "../src/features/art/storage";
import { makeArtBackup, planArtRestore, readArtBackup } from "../src/features/art/backup";
import { prepareSvg } from "../src/features/art/svg";

const MiB = 1024 ** 2;
const fixtureSize = MiB / 4;
const payload = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30">' +
  '<defs><linearGradient id="g"><stop stop-color="#73a6cc"/><stop offset="1" stop-color="#ce5995"/></linearGradient></defs>' +
  '<rect width="60" height="30" rx="3" fill="url(#g)"/>';
const close = "--></svg>";
const encode = new TextEncoder();
const fixture = (index: number, bytes = fixtureSize) => {
  const prefix = payload + "<!-- fixture " + index + " ";
  return encode.encode(prefix + "p".repeat(bytes - prefix.length - close.length) + close);
};
const round = (value: number) => Math.round(value * 10) / 10;
const memory = () => {
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return heap ? round(heap.usedJSHeapSize / MiB) : null;
};
const delay = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (value: unknown, label: string) => { if (!value) throw Error(label); };
async function waitFor<T>(callback: () => T | false | undefined | null, label: string) {
  const start = performance.now();
  while (performance.now() - start < 12_000) {
    const value = callback();
    if (value) return value;
    await delay();
  }
  throw Error(label);
}

async function measureCatalog(size: number) {
  const repo = size === 100 ? artRepository : createArtRepository("phase41-capacity-" + size);
  const clean = createArtRepository("phase41-restore-" + size);
  const base = (await repo.load()).store;
  const entries = [], contents = new Map<string, Blob>();
  const heapBefore = memory();
  let started = performance.now();
  for (let index = 0; index < size * 4; index++) {
    const { source, blob } = await prepareSvg(fixture(index));
    entries.push(newArtAsset({ ...newArtMeta("样本 " + String(index).padStart(4, "0")), tags: ["合成素材"] }, source));
    contents.set(source.hash, blob);
  }
  const prepare = round(performance.now() - started);
  started = performance.now();
  let stored = await repo.commit(base, { ...base, assets: entries }, contents);
  const importCommit = round(performance.now() - started);
  const heapAfterImport = memory();

  await repo.close();
  started = performance.now();
  const catalog = await repo.load();
  const cold = round(performance.now() - started);
  check(catalog.store.assets.length === size * 4, "Catalog count");
  const bytes = [...artContentRefs(catalog.store).values()].reduce((sum, item) => sum + item, 0);
  check(bytes === size * MiB, "Raw fixture size");
  const first = stored.assets[0];
  const rename = [];
  const describe = [];
  for (let i = 0; i < 7; i++) {
    started = performance.now();
    stored = await repo.commit(stored, { ...stored, assets: stored.assets.map((asset) => asset.id === first.id
      ? { ...asset, meta: { ...asset.meta, name: "样本 0000 " + i } } : asset) });
    rename.push(round(performance.now() - started));
    started = performance.now();
    stored = await repo.commit(stored, { ...stored, assets: stored.assets.map((asset) => asset.id === first.id
      ? { ...asset, meta: { ...asset.meta, description: "样本描述 " + i, tags: ["合成素材", "阶段 " + i] } } : asset) });
    describe.push(round(performance.now() - started));
  }
  const file = await prepareSvg(fixture(100_000, fixtureSize));
  started = performance.now();
  stored = await repo.commit(stored, saveArtRevision(stored, first.id, file.source, "替换"), new Map([[file.source.hash, file.blob]]));
  const replace = round(performance.now() - started);
  started = performance.now();
  const backup = await makeArtBackup(stored, { kind: "all" }, repo.readBlob);
  const backupMs = round(performance.now() - started);
  const heapAfterBackup = memory();
  started = performance.now();
  const imported = await readArtBackup(backup);
  const blank = (await clean.load()).store;
  const plan = planArtRestore(blank, imported, "copy");
  await clean.commit(blank, plan.store, plan.blobs, "checkpoint");
  const restore = round(performance.now() - started);
  check((await clean.load()).store.assets.length === size * 4, "Clean restore count");
  const digest = currentRevision(stored.assets[0]).source;
  check(digest.type === "svg" && (await clean.readBlob(digest.hash, digest.bytes, true)).size === fixtureSize, "Restored current revision");
  const history = [...artContentRefs(stored).values()].reduce((sum, item) => sum + item, 0) - bytes;
  if (size !== 100) await repo.close();
  await clean.close();
  const percentiles = (times: number[]) => {
    const sorted = times.slice().sort((a, b) => a - b);
    return [sorted[3], sorted[6]];
  };
  return { size, files: entries.length, manifestBytes: encode.encode(JSON.stringify(stored)).byteLength,
    prepare, importCommit, cold, renameP50P90: percentiles(rename), describeP50P90: percentiles(describe),
    replace, backupMs, backupBytes: backup.size, restore, history, heapBefore, heapAfterImport, heapAfterBackup, heapAfterRestore: memory() };
}

async function measureUI() {
  const frame = document.createElement("iframe");
  frame.width = "1440";
  frame.height = "860";
  frame.src = "/workbench-app";
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  document.body.style.margin = "0";
  document.body.append(frame);
  await loaded;
  const child = frame.contentWindow as Window & typeof globalThis;
  const doc = frame.contentDocument!;
  const action = (label: string) => [...doc.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
    el.getClientRects().length && el.textContent?.trim() === label);
  let created = 0, revoked = 0;
  const create = child.URL.createObjectURL.bind(child.URL), revoke = child.URL.revokeObjectURL.bind(child.URL);
  child.URL.createObjectURL = (blob) => { created++; return create(blob); };
  child.URL.revokeObjectURL = (url) => { revoked++; revoke(url); };
  const decoded = () => [...doc.querySelectorAll<HTMLImageElement>("[data-asset-id] img")].filter((image) => image.naturalWidth).length;
  const nav = await waitFor(() => action("美术资产"), "Art navigation");
  let began = performance.now();
  nav.click();
  const scroll = await waitFor(() => doc.querySelector<HTMLElement>("[data-art-scroll]"), "Art page loaded");
  const directoryMs = round(performance.now() - began);
  await waitFor(() => decoded() >= 4, "Thumbnails decoded");
  const firstThumbnailMs = round(performance.now() - began);
  const initialThumbs = created;
  const initialMounted = decoded();
  check(initialThumbs < 60, "Eager full-page thumbnails");
  const scrollMs = [];
  for (const fraction of [0.4, 1, 0.6, 0]) {
    began = performance.now();
    scroll.scrollTop = Math.round((scroll.scrollHeight - scroll.clientHeight) * fraction);
    await new Promise<void>((resolve) => child.requestAnimationFrame(() => child.requestAnimationFrame(() => resolve())));
    await waitFor(() => decoded() >= 4, "Scroll thumbnails decode");
    scrollMs.push(round(performance.now() - began));
  }
  const selectionBegan = performance.now();
  const assets = Array.from(doc.querySelectorAll<HTMLButtonElement>("[data-asset-id] button"));
  for (const button of assets.slice(0, 25)) { button.click(); await delay(16); }
  const selectionMs = round(performance.now() - selectionBegan);
  const peakUrls = created - revoked;
  action("角色卡")!.click();
  await waitFor(() => revoked === created, "Object URLs leaked after leaving art library");
  const released = created - revoked;
  frame.remove();
  return { directoryMs, firstThumbnailMs, initialThumbs, initialMounted, scrollMs, selectionMs, peakUrls, created, revoked, released, heapAfterUi: memory() };
}

try {
  const sizes = [];
  for (const scale of [1, 10, 50, 100]) sizes.push(await measureCatalog(scale));
  const ui = await measureUI();
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics: { sizes, ui } }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL", error: (error as Error).stack }) });
}
