import { deriveSvg, prepareSvg, readSvgText } from "../src/features/art/svg";
import { artAiCatalog, currentRevision, emptyArtStore, newArtAsset, newArtMeta, resolveArtRevision, saveArtRevision } from "../src/features/art/model";
import { artRepository, createArtRepository } from "../src/features/art/storage";
import { makeArtBackup, planArtRestore, readArtBackup } from "../src/features/art/backup";
import { loadArtImage } from "../src/features/art/remote";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const encode = (value: string) => new TextEncoder().encode(value);
const simple = '<svg ' + NS + ' viewBox="0 0 60 60"><rect width="60" height="60" fill="#e08f23"/></svg>';
const complex = '<svg ' + NS + ' viewBox="0 0 100 100" style="--ink:#13579b"><defs>' +
  '<linearGradient id="shine"><stop stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient>' +
  '<radialGradient id="round"><stop stop-color="#666"/><stop offset="1" stop-color="white"/></radialGradient>' +
  '<pattern id="tile" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="url(#round)"/></pattern>' +
  '<mask id="opaque"><rect width="100" height="100" fill="white"/></mask>' +
  '<clipPath id="crop"><rect width="100" height="100"/></clipPath>' +
  '<filter id="blur"><feGaussianBlur stdDeviation="0.2"/></filter><path id="corner" d="M0 0H12V12Z" fill="currentColor"/>' +
  '</defs><rect width="100" height="60" fill="url(#shine)" mask="url(#opaque)" clip-path="url(#crop)" filter="url(#blur)"/>' +
  '<rect y="70" width="100" height="20" fill="url(#tile)"/><use href="#corner" x="83" y="80"/>' +
  '<circle cx="50" cy="67" r="5" style="fill:var(--ink)"/></svg>';

function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
async function rejected(run: () => Promise<unknown>, message: string) {
  let failure = false;
  try { await run(); } catch { failure = true; }
  check(failure, message);
}
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(read: () => T | null | undefined | false, label: string) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await wait();
  }
  throw Error("Timed out: " + label + "\n" + app?.body.textContent?.slice(-1900));
}
const frame = document.createElement("iframe");
frame.width = "1390";
frame.height = "860";
let app: Document, win: Window & typeof globalThis;
const results: Record<string, number> = {};
const confirmations: string[] = [];

async function appPage(path = "/workbench-app") {
  const ready = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  frame.src = path;
  if (!frame.isConnected) document.body.append(frame);
  await ready;
  app = frame.contentDocument!;
  win = frame.contentWindow as typeof win;
  win.confirm = (question) => { confirmations.push(question); return true; };
}
const displayed = (element: HTMLElement) => element.getClientRects().length > 0;
const button = (title: string, root: ParentNode = app) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
  displayed(el) && !el.disabled && (el.textContent?.trim() === title || el.ariaLabel === title));
async function click(title: string, root?: ParentNode) {
  (await until(() => button(title, root), title)).click();
  await wait();
}
async function dialog() { return until(() => app.querySelector<HTMLDialogElement>("dialog[open]"), "dialog"); }
async function change(label: string, value: string, root: ParentNode) {
  const element = await until(() => [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,textarea,select")].find((el) =>
    el.ariaLabel === label || [...el.labels ?? []].some((entry) => entry.textContent?.startsWith(label))), label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
  element.dispatchEvent(new win.Event(element instanceof win.HTMLSelectElement ? "change" : "input", { bubbles: true }));
  await wait();
}
async function nativeFiles(files: Array<{ name: string; contents: BlobPart }>) {
  const input = app.querySelector<HTMLInputElement>('input[aria-label="选择 SVG 文件"]')!;
  const transfer = new win.DataTransfer();
  for (const file of files) transfer.items.add(new win.File([file.contents], file.name));
  input.files = transfer.files;
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
}
function context(target: HTMLElement, x = 30, y = 30) {
  const event = new win.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
async function menu() { return until(() => app.querySelector<HTMLElement>('[role="menu"]'), "context menu"); }
async function selectAsset(name: string) {
  const asset = await until(() => app.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]'), name);
  asset.click();
  return asset;
}

async function staticSvg() {
  const result = deriveSvg(encode(complex), "first");
  check(result.preview && result.info.features.length === 7 &&
    result.info.palette.includes("currentColor") && result.info.palette.includes("variables"), "Complex SVG features changed");
  check(result.preview.includes('href="#first-corner"') && result.preview.includes("url(#first-shine)"), "References not scoped");
  check(deriveSvg(encode(complex), "second").preview!.includes("second-shine"), "Instance namespace");
  const paint = async (svg: string) => {
    const image = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    image.src = url;
    try {
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 100;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0, 100, 100);
      return (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
    } finally { URL.revokeObjectURL(url); }
  };
  const pixel = await paint(result.preview);
  check(pixel(10, 30)[0] > pixel(10, 30)[2] && pixel(90, 30)[2] > pixel(90, 30)[0], "Gradient render");
  check(pixel(50, 67)[2] > 120, "CSS color variable render");
  const probe = '<svg ' + NS + ' onload="void 0"><script>void 0</script><foreignObject><p>fixture</p></foreignObject>' +
    '<style>@import "/blocked-resource";</style><image href="/blocked-resource"/><use href="/blocked-resource"/>' +
    '<animate attributeName="href"/><rect width="100" height="100" fill="url(/blocked-resource)"/>' +
    '<g style="fill:url(javascript:fixture); --ink:red"><path d="M0 0L1 1"/></g></svg>';
  const clean = deriveSvg(encode(probe));
  check(clean.preview && clean.info.diagnostics.length >= 7 && !/script|onload|foreignObject|blocked-resource|animate/i.test(clean.preview), "Policy canaries remained");
  await paint(clean.preview);
  check(deriveSvg(encode('<!DOCTYPE svg [<!ENTITY fixture "test">]><svg ' + NS + '><text>&fixture;</text></svg>')).preview === null, "DTD quarantine");
  check(deriveSvg(encode('<svg ' + NS + '><g id="item"><use href="#item"/></g></svg>')).preview === null, "Reference cycle");
  check(deriveSvg(encode('<svg '+NS+'>' + '<g>'.repeat(50) + '</g>'.repeat(50) + '</svg>')).preview === null, "SVG depth limit");
  check(deriveSvg(encode('<svg '+NS+'><defs><filter id="wide" width="500%"><feGaussianBlur stdDeviation="99"/></filter></defs><rect filter="url(#wide)"/></svg>')).info.diagnostics.length >= 2, "Filter budget");
  await rejected(async () => deriveSvg(encode('<svg '+NS+'><g></svg>')), "Malformed XML admitted");
  results.svgChecks = 10;
}

async function backupRoundtrip() {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...encode(simple.replace("><rect", ">\r\n<rect"))]);
  const original = await prepareSvg(bytes);
  const library = createArtRepository("phase-41-source");
  const fresh = createArtRepository("phase-41-clean");
  const base = (await library.load()).store;
  const asset = newArtAsset({ ...newArtMeta("Gold", "sub"), tags: ["gold"], description: "fixture" }, original.source);
  const other = newArtAsset(newArtMeta("Pending", "top"), { type: "remote-image", url: null });
  let next = { ...base, assets: [asset, other], folders: [{ id: "top", parentId: null, name: "Top" }, { id: "sub", parentId: "top", name: "Sub" }],
    uses: [{ id: "fixed", owner: { kind: "project" as const, id: "fixture", label: "项目" }, asset: { id: asset.id, revision: 1 } },
      { id: "follow", owner: { kind: "character" as const, id: "fixture", label: "角色" }, asset: { id: asset.id } }],
  };
  const replacement = await prepareSvg(encode(complex));
  next = saveArtRevision(next, asset.id, replacement.source, "replacement") as typeof next;
  const saved = await library.commit(base, next, new Map([[original.source.hash, original.blob], [replacement.source.hash, replacement.blob]]));
  await rejected(() => library.commit(base, next), "Stale transaction was accepted");
  const portable = await makeArtBackup(saved, { kind: "folder", id: "top" }, library.readBlob);
  const backup = await readArtBackup(portable);
  const blank = (await fresh.load()).store;
  const plan = planArtRestore(blank, backup, "copy");
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.name === "catalog" && key === "current") throw new DOMException("synthetic disk failure", "QuotaExceededError");
    return put.call(this, value, key);
  };
  try { await rejected(() => fresh.commit(blank, plan.store, plan.blobs, "checkpoint"), "Failed restore was reported as success"); }
  finally { IDBObjectStore.prototype.put = put; }
  check(!(await fresh.load()).recoveryAvailable && !(await fresh.load()).store.assets.length, "Restore failure partially saved");
  const restored = await fresh.commit(blank, plan.store, plan.blobs, "checkpoint");
  const loaded = (await fresh.load()).store;
  check(loaded.assets[0].id === asset.id && loaded.assets[1].id === other.id && loaded.assets[0].meta.tags[0] === "gold", "Identity metadata roundtrip");
  check(loaded.folders[1].parentId === "top" && loaded.assets[0].meta.folderId === "sub", "Folder graph roundtrip");
  check(resolveArtRevision(loaded, loaded.uses[0].asset)?.revision.number === 1 &&
    resolveArtRevision(loaded, loaded.uses[1].asset)?.revision.number === 2, "Reference graph roundtrip");
  const blob = await fresh.readBlob(original.source.hash, original.source.bytes, true);
  check(new Uint8Array(await blob.arrayBuffer()).every((value, index) => value === bytes[index]), "Original bytes roundtrip");
  check(!JSON.stringify(artAiCatalog(loaded)).includes("M0 0H12"), "SVG source leaked into AI directory");
  check((await fresh.rollback(restored)).assets.length === 0, "Rollback readback");
  await rejected(() => fresh.commit(restored, plan.store, plan.blobs, "checkpoint"), "Stale restore not rejected");
  const tampered = JSON.parse(await portable.text());
  tampered.contents[0].base64 = (tampered.contents[0].base64[0] === "A" ? "B" : "A") + tampered.contents[0].base64.slice(1);
  await rejected(() => readArtBackup(new Blob([JSON.stringify(tampered)])), "Bad digest accepted");
  tampered.schemaVersion = 100;
  await rejected(() => readArtBackup(new Blob([JSON.stringify(tampered)])), "Unknown schema accepted");
  const noPayload = JSON.parse(await portable.text());
  noPayload.contents.pop();
  await rejected(() => readArtBackup(new Blob([JSON.stringify(noPayload)])), "Incomplete backup accepted");
  const utf16 = new Uint8Array(2 + simple.length * 2);
  utf16.set([0xff, 0xfe]);
  for (let i = 0; i < simple.length; i++) utf16[2 + i * 2] = simple.charCodeAt(i);
  check(readSvgText(utf16) === simple && (await prepareSvg(utf16)).blob.size === utf16.length, "UTF-16 original");
  await Promise.all([library.close(), fresh.close()]);
  results.backupChecks = 14;
}

async function ui() {
  const key = "stcm.workspace";
  localStorage.setItem(key, '{"worldbooks":');
  await appPage();
  await until(() => app.body.textContent?.includes("工作区已停止写入"), "workspace gate");
  check(localStorage.getItem(key) === '{"worldbooks":', "Corrupt workspace overwritten by UI");
  frame.remove();
  localStorage.removeItem(key);
  await appPage();

  let fetched = 0;
  const originalFetch = win.fetch.bind(win);
  win.fetch = async (request, init) => {
    if (!String(request).startsWith("https:")) return originalFetch(request, init);
    fetched++;
    check(init?.redirect === "error" && init.credentials === "omit" && init.referrerPolicy === "no-referrer", "Remote request properties");
    return new Response(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8AARQMBgUxkH1sAAAAASUVORK5CYII="), (char) => char.charCodeAt(0)), {
      headers: { "Content-Type": "image/png" },
    });
  };

  await click("美术资产");
  await until(() => app.querySelector('[aria-label="素材浏览"]'), "asset library loaded");
  await click("新建", app.querySelector('aside[aria-label="素材文件夹"]')!);
  await change("文件夹名称", "父文件夹", await dialog());
  await click("保存", await dialog());
  await until(() => button("父文件夹"), "folder created");
  context(button("父文件夹")!);
  await click("新建子文件夹", await menu());
  await change("文件夹名称", "子文件夹", await dialog());
  await click("保存", await dialog());
  await click("子文件夹");
  await click("导入 SVG");
  const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...encode(complex)]);
  await nativeFiles([{ name: "装饰.svg", contents: bom }, { name: "皇冠.svg", contents: simple }, { name: "错误.svg", contents: "<html>" }]);
  await until(() => app.body.textContent?.includes("错误.svg · 导入失败"), "batch per-file results");
  await until(() => app.querySelectorAll("[data-asset-id] img").length >= 2, "lazy thumbnails");
  const saved = (await artRepository.load()).store;
  const svg = saved.assets.find((asset) => asset.meta.name === "装饰")!;
  const source = currentRevision(svg).source;
  check(source.type === "svg" && (await artRepository.readBlob(source.hash, source.bytes, true)).size === bom.length, "UI byte preservation");
  const svgButton = await selectAsset("装饰");
  check(context(svgButton, win.innerWidth - 1, win.innerHeight - 1), "Single SVG context not claimed");
  let popup = await menu();
  await wait();
  const bounds = popup.getBoundingClientRect();
  check(bounds.right <= app.documentElement.clientWidth && bounds.bottom <= app.documentElement.clientHeight, "Menu outside viewport");
  check(app.activeElement?.textContent === "编辑素材", "Menu initial focus");
  app.activeElement?.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End", bubbles: true }));
  check(app.activeElement?.textContent?.includes("删除素材"), "Menu keyboard End");
  app.activeElement?.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await until(() => !app.querySelector('[role="menu"]'), "Escape did not close menu");
  check(app.activeElement === svgButton, "Menu focus was not restored");
  svgButton.dispatchEvent(new win.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
  popup = await menu();
  await click("查看或编辑 SVG 源码", popup);
  const editor = await dialog();
  const textarea = [...editor.querySelectorAll("textarea")].at(-1)!;
  check(!context(textarea), "Source editor lost native menu");
  check(textarea.value.includes('linearGradient id="shine"'), "Raw SVG lost");
  await change("SVG 源码", simple, editor);
  await click("保存", editor);
  await until(() => !app.querySelector("dialog[open]"), "revision committed");
  await click("修订", app.querySelector('[aria-label="素材详情"]')!);
  check(app.body.textContent?.includes("v2 · 保存素材内容"), "New source revision");
  await click("恢复为当前");
  await until(() => app.body.textContent?.includes("v3 · 恢复 v1"), "Historical restore");
  await selectAsset("装饰");
  const crownCheck = app.querySelector<HTMLInputElement>('input[aria-label="选择 皇冠"]')!;
  crownCheck.click();
  context(svgButton);
  popup = await menu();
  check(popup.textContent?.includes("批量删除") && !popup.textContent?.includes("放大预览"), "Selected multi-context scope");
  await click("管理标签", popup);
  await change("标签", "古典，金色", await dialog());
  await click("保存", await dialog());
  await until(() => !app.querySelector('dialog[open]'), "batch tags saved");
  await change("按标签筛选", "金色", app);
  await click("详细列表");
  check(app.querySelectorAll("[data-asset-id]").length === 2, "Tag filter count");
  await change("搜索素材名称或描述", "皇冠", app);
  await until(() => app.querySelectorAll("[data-asset-id]").length === 1, "Search/selection");
  await change("搜索素材名称或描述", "", app);
  await change("按标签筛选", "", app);
  await click("所选素材操作");
  await click("移动到文件夹", await menu());
  await change("目标目录", saved.folders.find((item) => item.name === "父文件夹")!.id, await dialog());
  await click("保存", await dialog());
  await until(() => app.querySelectorAll("[data-asset-id]").length === 0, "Batch move");
  check(context(app.querySelector<HTMLElement>("[data-art-scroll]")!), "Blank context");
  await click("添加图床素材", await menu());
  const remote = await dialog();
  await change("名称", "海报", remote);
  await change("HTTPS 图床链接", "https://1.1.1.1/phase41-fixture.png", remote);
  await click("保存", remote);
  await until(() => !app.querySelector('dialog[open]'), "Remote image link saved");
  await selectAsset("海报");
  context(app.querySelector<HTMLButtonElement>('button[aria-label="海报"]')!);
  popup = await menu();
  check(popup.textContent?.includes("复制图床链接") && !popup.textContent?.includes("替换 SVG"), "Type-specific menu");
  await click("放大预览", popup);
  check(fetched === 0, "Network request before explicit action");
  await click("联网预览真实图片", await dialog());
  await until(() => fetched === 1 && (app.querySelector('dialog img') as HTMLImageElement)?.naturalWidth === 1, "Explicit remote decode");
  await change("背景", "black", await dialog());
  await click("关闭", await dialog());
  await click("父文件夹");
  await selectAsset("皇冠");
  context(app.querySelector<HTMLButtonElement>('button[aria-label="皇冠"]')!);
  await menu();
  app.querySelector("header")!.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true }));
  await until(() => !app.querySelector('[role="menu"]'), "Outside click");
  check(confirmations.length === 0, "Unexpected data-changing confirmation");
  const anchorClick = win.HTMLAnchorElement.prototype.click;
  const objectURL = win.URL.createObjectURL.bind(win.URL);
  let exported: Blob | undefined;
  let filename = "";
  win.URL.createObjectURL = (data) => {
    if (data instanceof win.Blob && ["application/json", "application/zip"].includes(data.type)) exported = data;
    return objectURL(data);
  };
  win.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
  try {
    await click("备份与恢复");
    await click("备份整个资产库", await menu());
    await change("备份修订范围", "referenced", await dialog());
    await click("导出备份", await dialog());
    await until(() => filename.endsWith(".stcm-art.json"), "Backup download");
    check(exported, "Backup download blob");
    const downloaded = await readArtBackup(exported);
    check(downloaded.store.assets.length === 3 && downloaded.store.assets.every((asset) => asset.revisions.length === 1),
      "Backup chosen history scope");
    await click("选中筛选结果");
    await click("所选素材操作");
    await click("批量导出", await menu());
    await until(() => filename.endsWith(".zip"), "Batch ZIP download");
    check(exported?.type === "application/zip", "Batch ZIP blob");
    const archive = await exported.arrayBuffer();
    const header = new DataView(archive);
    check(header.getUint32(0, true) === 0x04034b50 && header.getUint16(archive.byteLength - 12, true) === 2,
      "ZIP central directory entry count");
    const nameSize = header.getUint16(26, true);
    const dataOffset = 30 + nameSize;
    const name = new TextDecoder().decode(new Uint8Array(archive, 30, nameSize));
    const data = new Uint8Array(archive, dataOffset, header.getUint32(18, true));
    check(name.endsWith(".svg") && readSvgText(Uint8Array.from(data)).startsWith("<svg"), "Batch ZIP raw SVG payload");
  } finally {
    win.URL.createObjectURL = objectURL;
    win.HTMLAnchorElement.prototype.click = anchorClick;
  }
  const latest = (await artRepository.load()).store;
  check(latest.assets.length === 3 && latest.assets.filter((asset) => asset.meta.tags.includes("古典")).length === 2, "Stored UI result");
  check(!localStorage.getItem(key)?.includes("linearGradient"), "Pushed SVG into primary workspace");
  results.uiChecks = 29;

  const stub = window.fetch;
  window.fetch = async () => { throw new Error("redirect rejected by fetch"); };
  try {
    await rejected(() => loadArtImage("https://1.1.1.1/fixture", new AbortController().signal), "Redirect failure hidden");
    await rejected(() => loadArtImage("https://example.com/fixture", new AbortController().signal), "Web DNS host reached unverified route");
  } finally { window.fetch = stub; }
}

try {
  await staticSvg();
  await backupRoundtrip();
  await ui();
  check(emptyArtStore().schemaVersion === 1, "Asset schema");
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics: results }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL", error: (error as Error).stack + "\n" + app?.body.textContent?.slice(-2400) }) });
}
