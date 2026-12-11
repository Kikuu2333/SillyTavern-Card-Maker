import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ContextMenu, contextMenuAnchor, type ContextAction, type ContextMenuTarget } from "../components/ContextMenu";
import { ArtDialog, ArtMetaFields, FolderOptions, parseTags } from "../features/art/ArtForms";
import { ArtPreview, ArtThumbnail } from "../features/art/ArtPreview";
import { ART_BACKUP_EXT, analyzeArtBackup, makeArtBackup, planArtRestore, readArtBackup, type ArtBackupScope, type RestoreChoice } from "../features/art/backup";
import { exportManyArtAssets, exportOneArtAsset, saveArtFile } from "../features/art/export";
import {
  ART_ROLES, MAX_SVG_BYTES, collectArtFolders, currentRevision, deleteArtAssets, deleteArtFolder, deleteArtRevision,
  newArtAsset, newArtMeta, reverseArtUses, saveArtRevision, type ArtAsset, type ArtFolder, type ArtMeta,
  type ArtRevision, type BeautificationStore,
} from "../features/art/model";
import { validateArtUrl } from "../features/art/remote";
import { artRepository } from "../features/art/storage";
import { prepareSvg, readSvgText, svgTextBytes } from "../features/art/svg";
import { indexWorldBook, moveFolder } from "../features/worldbook/folders";
import { pickLocalFile } from "../utils/fileio";
import { genId } from "../utils/id";

type Filter = "all" | "svg" | "remote-image";
type Sort = "name" | "newest" | "category";
type Pane = "info" | "history" | "uses";
type Interaction = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>;
type Editor =
  | { kind: "asset"; meta: ArtMeta; id?: string; type: "svg" | "remote-image" | "meta"; text: string; originalText?: string }
  | { kind: "folder"; folder: ArtFolder; title: string }
  | { kind: "move" | "tags"; ids: string[] }
  | { kind: "preview"; asset: ArtAsset; revision: ArtRevision }
  | { kind: "backup"; scope: ArtBackupScope }
  | { kind: "restore"; backup: Awaited<ReturnType<typeof readArtBackup>> };
const PAGE_SIZE = 60;
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const asName = (name: string) => name.replace(/\.svg$/i, "").trim().slice(0, 160) || "未命名 SVG";
const sortNames = new Intl.Collator("zh-CN", { numeric: true });
const action = (label: string, run: () => void, disabled = false, danger = false): ContextAction => ({ label, run, disabled, danger });

export default function ArtPage() {
  const [state, setState] = useState<{ store: BeautificationStore; recoveryAvailable: boolean }>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [message, setMessage] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [folder, setFolder] = useState<string | null | undefined>(undefined);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState<string>();
  const anchor = useRef<string | undefined>(undefined);
  const [editor, setEditor] = useState<Editor>();
  useEffect(() => { setError(""); }, [editor]);
  const [pane, setPane] = useState<Pane>("info");
  const [menu, setMenu] = useState<ContextMenuTarget>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const closeEditor = () => { setEditor(undefined); setError(""); };
  const [view, setView] = useState<"grid" | "list">("grid");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [page, setPage] = useState(0);
  const [localTarget, setLocalTarget] = useState<string | null>(null);
  const [replaceId, setReplaceId] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const term = useDeferredValue(query.trim().toLocaleLowerCase());

  const reload = useCallback(async () => {
    setError("");
    try { setState(await artRepository.load()); }
    catch (cause) { setState(undefined); setError(errorText(cause)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const store = state?.store;
  const index = useMemo(() => indexWorldBook({
    folders: store?.folders ?? [],
    entries: (store?.assets ?? []).map((asset) => ({ id: asset.id, folderId: asset.meta.folderId })),
  }), [store?.folders, store?.assets]);
  const inventory = useMemo(() => {
    const categories = new Set<string>(), tags = new Set<string>(), refs = new Map<string, number>();
    for (const asset of store?.assets ?? []) {
      if (asset.meta.category) categories.add(asset.meta.category);
      for (const item of asset.meta.tags) tags.add(item);
    }
    for (const use of store?.uses ?? []) refs.set(use.asset.id, (refs.get(use.asset.id) ?? 0) + 1);
    return { categories: [...categories].sort(sortNames.compare), tags: [...tags].sort(sortNames.compare), refs };
  }, [store]);
  const visible = useMemo(() => (store?.assets ?? []).filter((asset) => {
    const { meta } = asset;
    return (folder === undefined || folder === meta.folderId) && (filter === "all" || currentRevision(asset).source.type === filter) &&
      (!category || (category.startsWith("role:") ? meta.role === category.slice(5) : meta.category === category.slice(5))) &&
      (!tag || meta.tags.includes(tag)) && (!term || (meta.name + "\n" + meta.description).toLocaleLowerCase().includes(term));
  }).sort((a, b) => (sort === "newest" ? currentRevision(b).at - currentRevision(a).at :
    sort === "category" ? sortNames.compare(a.meta.category || ART_ROLES[a.meta.role], b.meta.category || ART_ROLES[b.meta.role]) : 0) ||
    sortNames.compare(a.meta.name, b.meta.name)), [store?.assets, folder, filter, category, tag, term, sort]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visiblePage = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  useEffect(() => { setPage(0); }, [folder, term, filter, category, tag, sort, view]);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [currentPage, view]);

  const selectedAsset = store?.assets.find(({ id }) => focused === id);
  function selectFolder(id: string | null | undefined) {
    setFolder(id);
    setFocused(undefined);
    setSelected(new Set());
    anchor.current = undefined;
  }
  function selectAsset(id: string, modify = false, range = false) {
    if (range && anchor.current) {
      const from = visible.findIndex((asset) => asset.id === anchor.current);
      const to = visible.findIndex((asset) => asset.id === id);
      if (from >= 0 && to >= 0) {
        const ids = visible.slice(Math.min(from, to), Math.max(from, to) + 1).map((asset) => asset.id);
        setSelected((current) => new Set(modify ? [...current, ...ids] : ids));
        setFocused(id);
        setPane("info");
        return;
      }
    }
    setSelected((current) => {
      if (!modify) return new Set([id]);
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    setFocused(id);
    setPane("info");
    anchor.current = id;
  }

  async function task(run: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage([]);
    try { await run(); }
    catch (cause) { setError(errorText(cause)); }
    finally { running.current = false; setBusy(false); }
  }
  async function commit(next: BeautificationStore, blobs?: Map<string, Blob>, restore = false) {
    if (!state) throw new Error("美术资产库仍在读取。");
    const saved = await artRepository.commit(state.store, next, blobs, restore ? "checkpoint" : "edit");
    setState({ store: saved, recoveryAvailable: restore || state.recoveryAvailable });
    return saved;
  }

  const importFiles = (target: string | null, id?: string) => {
    setLocalTarget(target);
    setReplaceId(id);
    const input = fileInput.current!;
    input.multiple = !id;
    input.value = "";
    input.click();
  };
  async function filesPicked(files: File[], forFolder: string | null, replacement?: string) {
    if (!store || !files.length) return;
    await task(async () => {
      let next = store;
      const additions = new Map<string, Blob>();
      const results: string[] = [];
      const assets: ArtAsset[] = [];
      const known = new Set(store.assets.flatMap((asset) => asset.revisions.flatMap(({ source }) =>
        source.type === "svg" ? [source.hash] : [])));
      for (const file of files) {
        try {
          if (!/\.svg$/i.test(file.name) || !file.size || file.size > MAX_SVG_BYTES) throw new Error("请选择不超过 2 MiB 的 .svg 文件。");
          const { source, blob } = await prepareSvg(new Uint8Array(await file.arrayBuffer()));
          const duplicate = known.has(source.hash);
          if (replacement) {
            next = saveArtRevision(next, replacement, source, "替换 SVG 文件");
          } else {
            assets.push(newArtAsset(newArtMeta(asName(file.name), forFolder), source));
          }
          additions.set(source.hash, blob);
          known.add(source.hash);
          results.push(file.name + " · 校验通过" + (duplicate ? "，内容重复" : "") +
            (source.info.diagnostics.length ? "，有 " + source.info.diagnostics.length + " 项预览诊断" : ""));
        } catch (cause) { results.push(file.name + " · 导入失败： " + errorText(cause)); }
      }
      if (additions.size) {
        if (assets.length) next = { ...next, assets: [...next.assets, ...assets] };
        try { await commit(next, additions); }
        catch (cause) { setMessage(results); throw new Error("本批未写入，资产库保持原状。 " + errorText(cause)); }
        if (replacement) selectAsset(replacement);
        else if (assets.length === 1) selectAsset(assets[0].id);
        else { setSelected(new Set(assets.map(({ id }) => id))); setFocused(assets[0]?.id); }
      }
      setMessage(results);
    });
  }

  const createAsset = (type: "svg" | "remote-image", target = folder ?? null) =>
    setEditor({ kind: "asset", type, meta: newArtMeta(type === "remote-image" ? "未命名图床素材" : "", target), text: "" });
  const createFolder = (parentId = folder ?? null) =>
    setEditor({ kind: "folder", title: "新建文件夹", folder: { id: genId(), name: "", parentId } });
  const editMeta = (asset: ArtAsset) => setEditor({ kind: "asset", type: "meta", id: asset.id, meta: asset.meta, text: "" });
  const preview = (asset: ArtAsset, revision = currentRevision(asset)) => setEditor({ kind: "preview", asset, revision });
  const showPane = (asset: ArtAsset, tab: Pane) => { setFocused(asset.id); setPane(tab); };

  function approveImpact(id: string, label: string) {
    if (!store) return false;
    const uses = reverseArtUses(store, id);
    if (!uses.length) return true;
    const follow = uses.filter((use) => use.asset.revision === undefined);
    const pinned = uses.filter((use) => use.asset.revision !== undefined);
    const owners = (list: typeof uses) => list.map((use) => (use.owner.label || use.owner.id) +
      (use.asset.revision === undefined ? "" : "（修订 " + use.asset.revision + "）")).join("、") || "无";
    return window.confirm(label + "\n跟随更新，相关输出可能需要重新封装：" + owners(follow) +
      "\n固定修订：" + owners(pinned) + "\n已导出的文件保留导出时的内容。");
  }

  function editSource(asset: ArtAsset) {
    const { source } = currentRevision(asset);
    void task(async () => {
      const text = source.type === "svg"
        ? readSvgText(new Uint8Array(await (await artRepository.readBlob(source.hash, source.bytes, true)).arrayBuffer()))
        : source.url ?? "";
      setEditor({ kind: "asset", id: asset.id, meta: asset.meta, text, originalText: text, type: source.type });
    });
  }

  async function saveAsset(edit: Extract<Editor, { kind: "asset" }>) {
    if (!store) return;
    const meta = { ...edit.meta, name: edit.meta.name.trim(), category: edit.meta.category.trim() };
    if (!meta.name) throw new Error("请输入素材名称。");
    let next = store;
    const pending = new Map<string, Blob>();
    const previous = edit.id ? store.assets.find((asset) => asset.id === edit.id) : undefined;
    if (edit.id && !previous) throw new Error("素材已不存在。");
    if (edit.type === "meta" || (previous && edit.text === edit.originalText)) {
      next = { ...store, assets: store.assets.map((asset) => asset.id === edit.id ? { ...asset, meta } : asset) };
    } else {
      const prior = previous ? currentRevision(previous).source : undefined;
      let source;
      if (edit.type === "svg") {
        const imported = await prepareSvg(svgTextBytes(edit.text));
        source = imported.source;
        if (prior?.type !== "svg" || prior.hash !== source.hash) pending.set(source.hash, imported.blob);
      } else source = { type: "remote-image" as const, url: validateArtUrl(edit.text) };
      const changed = !prior || (source.type === "svg" ? prior.type !== "svg" || source.hash !== prior.hash :
        prior.type !== "remote-image" || source.url !== prior.url);
      if (previous) {
        if (changed && !approveImpact(previous.id, "保存新的素材修订？")) return;
        const withRevision = changed ? saveArtRevision(store, previous.id, source, "保存素材内容") : store;
        next = { ...withRevision, assets: withRevision.assets.map((asset) => asset.id === previous.id ? { ...asset, meta } : asset) };
      } else {
        const asset = newArtAsset(meta, source, "新建素材");
        next = { ...store, assets: [...store.assets, asset] };
      }
    }
    const saved = await commit(next, pending);
    selectAsset(edit.id ?? saved.assets[saved.assets.length - 1].id);
    closeEditor();
  }

  const copy = (asset: ArtAsset, revision = currentRevision(asset)) => {
    if (!store) return;
    void task(async () => {
      const duplicate = newArtAsset({ ...asset.meta, name: (asset.meta.name + " 副本").slice(0, 160) }, revision.source, "另存为独立素材");
      await commit({ ...store, assets: [...store.assets, duplicate] });
      selectAsset(duplicate.id);
    });
  };
  const removeAssets = (assets: ArtAsset[]) => {
    if (!store || !assets.length) return;
    const ids = new Set(assets.map(({ id }) => id));
    const blocked = assets.filter(({ id }) => inventory.refs.has(id));
    if (blocked.length) { setError("请先处理这些素材的引用：" + blocked.map(({ meta }) => meta.name).join("、")); return; }
    if (!window.confirm("删除 " + assets.length + " 项美术素材及其修订？")) return;
    void task(async () => {
      await commit(deleteArtAssets(store, ids));
      setSelected(new Set());
      setFocused(undefined);
    });
  };
  const backup = (scope: ArtBackupScope) => setEditor({ kind: "backup", scope });
  const saveBackup = (scope: ArtBackupScope, history: "all" | "referenced") => {
    if (!store) return;
    void task(async () => {
      const file = await makeArtBackup(store, scope, artRepository.readBlob, history);
      if (await saveArtFile("美术资产备份." + ART_BACKUP_EXT, file, "json")) {
        setMessage(["素材备份已导出。"]);
        closeEditor();
      }
    });
  };
  const chooseBackup = () => void task(async () => {
    const file = await pickLocalFile(["json"]);
    if (file) setEditor({ kind: "restore", backup: await readArtBackup(file) });
  });
  const exportAssets = (assets: ArtAsset[]) => void task(async () => {
    if (assets.length === 1) { await exportOneArtAsset(assets[0]); return; }
    if (!assets.length) return;
    const report = await exportManyArtAssets(assets);
    setMessage(report.map(({ filename, status, reason }) =>
      filename + " · " + ({ success: "已导出", skipped: "已跳过", failed: "导出失败" }[status]) + (reason ? " · " + reason : "")));
  });
  const clipboard = (value: string) => void task(async () => {
    await navigator.clipboard.writeText(value);
    setMessage(["已复制到剪贴板。"]);
  });

  function assetActions(assets: ArtAsset[]): ContextAction[] {
    const ids = assets.map(({ id }) => id);
    const asset = assets[0];
    const common = [
      action("移动到文件夹", () => setEditor({ kind: "move", ids })),
      action("管理标签", () => setEditor({ kind: "tags", ids })),
      action(assets.length === 1 && currentRevision(asset).source.type === "svg" ? "导出原始 SVG" :
        assets.length === 1 ? "导出图床链接" : "批量导出", () => exportAssets(assets)),
      action("备份所选素材", () => backup({ kind: "selection", ids })),
      action(assets.length === 1 ? "删除素材" : "批量删除", () => removeAssets(assets), ids.some((id) => inventory.refs.has(id)), true),
    ];
    if (assets.length > 1) return common;
    const { source } = currentRevision(asset);
    return [
      action("编辑素材", () => editMeta(asset)),
      action("放大预览", () => preview(asset)),
      action("重命名", () => editMeta(asset)),
      action("创建副本", () => copy(asset)),
      action(source.type === "svg" ? "查看或编辑 SVG 源码" : "编辑图床链接", () => editSource(asset)),
      ...(source.type === "svg" ? [action("替换 SVG 文件", () => {
        if (approveImpact(asset.id, "替换此 SVG？")) importFiles(asset.meta.folderId, asset.id);
      })] : []),
      action("查看版本历史", () => showPane(asset, "history")),
      action("查看引用关系", () => showPane(asset, "uses")),
      action("复制素材 ID", () => clipboard(asset.id)),
      ...(source.type === "remote-image" && source.url ? [action("复制图床链接", () => clipboard(source.url!))] : []),
      ...common,
    ];
  }

  function folderActions(target: ArtFolder): ContextAction[] {
    return [
      action("新建子文件夹", () => createFolder(target.id)),
      action("导入 SVG 到此目录", () => importFiles(target.id)),
      action("添加图床素材到此目录", () => createAsset("remote-image", target.id)),
      action("重命名文件夹", () => setEditor({ kind: "folder", title: "重命名文件夹", folder: target })),
      action("移动文件夹", () => setEditor({ kind: "folder", title: "移动文件夹", folder: target })),
      action("备份文件夹", () => backup({ kind: "folder", id: target.id })),
      action("删除文件夹", () => {
        if (!store || !window.confirm("删除文件夹「" + target.name + "」？其中的素材和直接子文件夹将移至上级目录。")) return;
        void task(async () => {
          await commit(deleteArtFolder(store, target));
          if (folder === target.id) selectFolder(target.parentId);
        });
      }, false, true),
    ];
  }
  function emptyActions(): ContextAction[] {
    return [
      action("新建文件夹", () => createFolder()),
      action("粘贴 SVG 源码", () => createAsset("svg")),
      action("导入 SVG 文件", () => importFiles(folder ?? null)),
      action("添加图床素材", () => createAsset("remote-image")),
      action("按名称排序", () => setSort("name")),
      action("按最新修订排序", () => setSort("newest")),
      action("按类别排序", () => setSort("category")),
      action(view === "grid" ? "切换为详细列表" : "切换为缩略图网格", () => setView(view === "grid" ? "list" : "grid")),
    ];
  }
  const openMenu = (event: Interaction, label: string, getItems: () => ContextAction[]) => {
    if (busy) return;
    const position = contextMenuAnchor(event);
    if (position) setMenu({ ...position, label, items: getItems() });
  };
  const assetMenu = (event: Interaction, asset: ArtAsset) => openMenu(event, "素材操作", () => {
    if (selected.has(asset.id) && selected.size > 1) return assetActions(store!.assets.filter(({ id }) => selected.has(id)));
    selectAsset(asset.id);
    return assetActions([asset]);
  });
  const clickMenu = (event: MouseEvent<HTMLButtonElement>, label: string, items: ContextAction[]) => {
    const trigger = event.currentTarget;
    const rect = trigger.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4, trigger, label, items });
  };

  if (!store) return <section className="space-y-3 p-6"><h1 className="font-semibold">美术资产库</h1>
    {error ? <><p role="alert">{error}</p><p>请保留当前应用储存。可在独立的浏览器配置或工作区中验证素材备份。</p>
      <button className="btn" onClick={() => void reload()}>重新读取</button></> : <p role="status">正在读取美术资产目录…</p>}
  </section>;

  const activeSelection = store.assets.filter(({ id }) => selected.has(id));
  const folderRows = [...index.walk(null, (id) => !collapsed.has(id))];
  const folderLabel = folder === undefined ? "全部素材" : folder === null ? "未分类" : index.foldersById.get(folder)?.name || "文件夹";
  return <section className="flex h-full min-h-0 flex-col bg-bg" aria-label="美术资产库">
    <header className="border-b border-border bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-base font-semibold">美术资产库</h1>
        <button className="btn btn-primary" disabled={busy} onClick={() => importFiles(folder ?? null)}>导入 SVG</button>
        <button className="btn" disabled={busy} onClick={() => createAsset("svg")}>粘贴 SVG</button>
        <button className="btn" disabled={busy} onClick={() => createAsset("remote-image")}>添加图床素材</button>
        <button className="btn" disabled={busy} onClick={(event) => clickMenu(event, "资产库备份", [
          action("备份整个资产库", () => backup({ kind: "all" })),
          action("从素材备份恢复", chooseBackup),
          action("回到上次恢复前", () => {
            if (!window.confirm("恢复到上次导入备份之前的资产库？将保留当前目录作为下一次恢复点。")) return;
            void task(async () => {
              setState({ store: await artRepository.rollback(store), recoveryAvailable: true });
              selectFolder(undefined);
              setMessage(["已恢复上一个资产库状态。"]);
            });
          }, !state?.recoveryAvailable),
        ])}>备份与恢复</button>
        <button className="btn ml-auto" disabled={busy} onClick={() => void task(async () => {
          const loaded = await artRepository.load();
          setState(loaded);
          selectFolder(undefined);
        })}>刷新目录</button>
        {busy && <span role="status" className="text-xs text-muted">正在处理…</span>}
      </div>
      {!editor && error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
      {message.length > 0 && <details className="mt-2 text-xs text-muted" open={message.length < 4}>
        <summary>操作结果（{message.length}）</summary>
        <ul className="mt-1 max-h-36 overflow-auto" aria-label="逐项结果">
          {message.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </details>}
    </header>
    <div className="flex min-h-0 flex-1">
      <aside className="w-44 shrink-0 overflow-auto border-r border-border bg-panel p-2 xl:w-56" aria-label="素材文件夹">
        <div className="mb-2 flex items-center justify-between gap-1 px-1">
          <h2 className="text-sm font-medium">文件夹</h2>
          <button className="btn" disabled={busy} onClick={() => createFolder()}>新建</button>
        </div>
        <button className={"block w-full rounded px-2 py-1 text-left text-sm " + (folder === undefined ? "bg-panel-2" : "")}
          onClick={() => selectFolder(undefined)}>全部素材 <small className="text-muted">{store.assets.length}</small></button>
        <button className={"block w-full rounded px-2 py-1 text-left text-sm " + (folder === null ? "bg-panel-2" : "")}
          onClick={() => selectFolder(null)}>未分类</button>
        {folderRows.map(({ folder: item, depth }) => <div key={item.id} className="flex items-center gap-1"
          style={{ marginInlineStart: Math.min(depth, 7) * 9 }}>
          {(index.children.get(item.id)?.length ?? 0) > 0 && <button className="btn !px-1" aria-label={(collapsed.has(item.id) ? "展开 " : "折叠 ") + item.name}
            aria-expanded={!collapsed.has(item.id)} onClick={() => setCollapsed((previous) => {
              const next = new Set(previous);
              if (!next.delete(item.id)) next.add(item.id);
              return next;
            })}>{collapsed.has(item.id) ? "▸" : "▾"}</button>}
          <button className={"min-w-0 flex-1 truncate rounded px-2 py-1 text-left text-sm " + (folder === item.id ? "bg-panel-2" : "")}
            title={index.folderPath(item.id).map(({ name }) => name).join(" / ")} onClick={() => selectFolder(item.id)}
            onContextMenu={(event) => openMenu(event, "文件夹操作", () => folderActions(item))}
            onKeyDown={(event) => openMenu(event, "文件夹操作", () => folderActions(item))}>{item.name}</button>
          <button className="btn !px-1" disabled={busy} aria-label={item.name + " 的文件夹操作"}
            onClick={(event) => clickMenu(event, "文件夹操作", folderActions(item))}>⋯</button>
        </div>)}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="space-y-2 border-b border-border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <h2 className="mr-1 font-medium">{folderLabel}</h2>
            <input className="input min-w-28 flex-1" type="search" aria-label="搜索素材名称或描述" placeholder="搜索名称或描述" value={query}
              onChange={(event) => setQuery(event.target.value)} />
            <select className="input" aria-label="按素材类型筛选" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
              <option value="all">所有类型</option><option value="svg">SVG</option><option value="remote-image">图床链接</option>
            </select>
            <select className="input max-w-36" aria-label="按类别筛选" value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="">所有类别</option>
              {Object.entries(ART_ROLES).map(([value, name]) => <option key={value} value={"role:" + value}>{name}</option>)}
              {inventory.categories.map((name) => <option key={name} value={"name:" + name}>{name}</option>)}
            </select>
            <select className="input max-w-32" aria-label="按标签筛选" value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="">所有标签</option>{inventory.tags.map((name) => <option key={name}>{name}</option>)}
            </select>
            <select className="input" aria-label="素材排序" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
              <option value="name">名称</option><option value="newest">最新修订</option><option value="category">类别</option>
            </select>
            <button className="btn" onClick={() => setView(view === "grid" ? "list" : "grid")}>{view === "grid" ? "详细列表" : "缩略图网格"}</button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span>{visible.length} 项 · 已选 {selected.size} 项</span>
            <button className="btn" disabled={!visible.length} onClick={() => setSelected(new Set(visible.map(({ id }) => id)))}>选中筛选结果</button>
            <button className="btn" disabled={!selected.size} onClick={() => setSelected(new Set())}>取消多选</button>
            <button className="btn" disabled={!activeSelection.length || busy}
              onClick={(event) => clickMenu(event, "素材操作", assetActions(activeSelection))}>所选素材操作</button>
          </div>
        </div>
        <div ref={scroller} data-art-scroll className="min-h-0 flex-1 overflow-auto p-3" tabIndex={0}
          aria-label="素材浏览" onContextMenu={(event) => openMenu(event, "资产库空白区域", emptyActions)}
          onKeyDown={(event) => openMenu(event, "资产库空白区域", emptyActions)}>
          {view === "list" && <div className="mb-2 grid grid-cols-[minmax(0,2fr)_1fr_1fr_auto] gap-2 border-b border-border pb-2 text-xs text-muted">
            <span>名称</span><span>类别与标签</span><span>修订</span><span>引用</span>
          </div>}
          <div className={view === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(135px,1fr))] gap-2" : "space-y-1"} aria-label="素材结果">
            {visiblePage.map((asset) => {
              const { source, number } = currentRevision(asset);
              const isSelected = selected.has(asset.id);
              return <div key={asset.id} data-asset-id={asset.id} tabIndex={-1} onContextMenu={(event) => assetMenu(event, asset)}
                className={"relative rounded border p-2 " +
                (isSelected ? "border-accent bg-panel-2" : "border-border bg-panel hover:bg-panel-2")}>
                <button type="button" className={"w-full min-w-0 text-left text-sm " +
                  (view === "list" ? "grid grid-cols-[minmax(0,2fr)_1fr_1fr_auto] items-center gap-2 pl-6" : "")}
                  aria-label={asset.meta.name} aria-pressed={isSelected} onClick={(event) => selectAsset(asset.id, event.ctrlKey || event.metaKey, event.shiftKey)}
                  onContextMenu={(event) => assetMenu(event, asset)} onKeyDown={(event) => assetMenu(event, asset)}
                  onDoubleClick={() => preview(asset)}>
                  {view === "grid" && <ArtThumbnail asset={asset} />}
                  <span className="block truncate font-medium" title={asset.meta.name}>{asset.meta.name}</span>
                  {view === "list" ? <>
                    <span className="truncate text-xs text-muted">{asset.meta.category || ART_ROLES[asset.meta.role]} {asset.meta.tags.join(" · ")}</span>
                    <span className="truncate text-xs text-muted">{source.type === "svg" ? "SVG" : "图床"} · v{number}</span>
                    <span className="text-xs text-muted">{inventory.refs.get(asset.id) ?? 0}</span>
                  </> : <span className="block truncate text-xs text-muted">{source.type === "svg" ?
                    "SVG" + (source.info.diagnostics.length ? " · 有诊断" : "") : source.url ? "图床链接" : "图床 · 待补链接"}</span>}
                </button>
                <input type="checkbox" className="absolute left-2 top-2" checked={isSelected} aria-label={"选择 " + asset.meta.name}
                  onChange={() => selectAsset(asset.id, true)} />
              </div>;
            })}
          </div>
          {!visible.length && <p className="p-4 text-sm text-muted">当前没有匹配的素材。</p>}
        </div>
        {pages > 1 && <footer className="flex items-center justify-center gap-3 border-t border-border py-2 text-xs">
          <button className="btn" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一页</button>
          <span>{currentPage + 1} / {pages}</span>
          <button className="btn" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>下一页</button>
        </footer>}
      </div>
      {selectedAsset && <aside className="w-64 shrink-0 overflow-auto border-l border-border bg-panel p-3 xl:w-80" aria-label="素材详情">
        <ArtDetails asset={selectedAsset} pane={pane} setPane={setPane} busy={busy} store={store}
          edit={() => editMeta(selectedAsset)} editSource={() => editSource(selectedAsset)}
          preview={(revision) => preview(selectedAsset, revision)}
          actions={(event) => clickMenu(event, "素材操作", assetActions([selectedAsset]))}
          copy={(revision) => copy(selectedAsset, revision)} download={(revision) => void task(async () => {
            await exportOneArtAsset(selectedAsset, revision);
          })}
          restore={(revision) => {
            if (!approveImpact(selectedAsset.id, "将此历史修订恢复为新的当前修订？")) return;
            void task(async () => { await commit(saveArtRevision(store, selectedAsset.id, revision.source, "恢复 v" + revision.number)); });
          }} remove={(revision) => {
            if (!window.confirm("删除历史修订 v" + revision.number + "？")) return;
            void task(async () => { await commit(deleteArtRevision(store, selectedAsset.id, revision.number)); });
          }} />
      </aside>}
    </div>
    <input type="file" accept=".svg,image/svg+xml" ref={fileInput} className="hidden" aria-label="选择 SVG 文件"
      onChange={(event) => void filesPicked(Array.from(event.target.files ?? []), localTarget, replaceId)} />
    {menu && <ContextMenu target={menu} close={closeMenu} />}
    {editor && <ArtEditor editor={editor} store={store} error={error} busy={busy} close={closeEditor}
      saveAsset={(edit) => void task(() => saveAsset(edit))}
      saveFolder={(item) => void task(async () => {
        if (!item.name.trim()) throw new Error("请输入文件夹名称。");
        const existing = index.foldersById.get(item.id);
        let next = store;
        if (existing) {
          if (existing.parentId !== item.parentId) next = moveFolder({ ...store, entries: [] }, item.id, item.parentId);
          next = { ...store, folders: next.folders.map((current) => current.id === item.id ? { ...item, name: item.name.trim() } : current) };
        } else next = { ...store, folders: [...store.folders, { ...item, name: item.name.trim() }] };
        await commit(next);
        closeEditor();
      })}
      batch={(ids, mutate) => void task(async () => {
        const chosen = new Set(ids);
        await commit({ ...store, assets: store.assets.map((asset) => chosen.has(asset.id) ?
          { ...asset, meta: mutate(asset.meta) } : asset) });
        closeEditor();
      })}
      backup={saveBackup}
      restore={(choice, contents) => void task(async () => {
        const plan = planArtRestore(store, contents, choice);
        if (choice === "update" && !window.confirm("显式更新同 ID 素材，并建立可回退的恢复点？跟随引用可能改变。")) return;
        await commit(plan.store, plan.blobs, true);
        try { setState(await artRepository.load()); }
        catch (cause) { throw new Error("恢复已提交，重新读取时遇到问题。 " + errorText(cause)); }
        selectFolder(undefined);
        setMessage(["素材备份已恢复。", ...plan.notes]);
        closeEditor();
      })} />}
  </section>;
}

function ArtDetails({ asset, pane, setPane, busy, store, edit, editSource, preview, actions, restore, copy, remove, download }: {
  asset: ArtAsset; pane: Pane; setPane(value: Pane): void; busy: boolean; store: BeautificationStore;
  edit(): void; editSource(): void; preview(revision?: ArtRevision): void; actions(event: MouseEvent<HTMLButtonElement>): void;
  restore(revision: ArtRevision): void; copy(revision: ArtRevision): void; remove(revision: ArtRevision): void; download(revision: ArtRevision): void;
}) {
  const current = currentRevision(asset);
  const source = current.source;
  const uses = reverseArtUses(store, asset.id);
  const meta = asset.meta;
  const pinned = new Set(uses.map((use) => use.asset.revision));
  return <>
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="truncate text-sm font-semibold" title={meta.name}>{meta.name}</h2>
      <button className="btn" disabled={busy} onClick={actions}>操作</button>
    </div>
    <div className="mb-3 flex items-center gap-1 border-b border-border pb-2 text-xs" aria-label="素材详情视图">
      {([["info", "详情"], ["history", "修订"], ["uses", "引用"]] as const).map(([value, label]) => <button
        key={value} className="btn" aria-pressed={pane === value} onClick={() => setPane(value)}>{label}</button>)}
    </div>
    {pane === "info" && <div className="space-y-3 text-xs">
      <div className="h-40 overflow-hidden rounded"><ArtPreview key={asset.id + "/" + current.number} asset={asset} /></div>
      <div className="flex flex-wrap gap-1">
        <button className="btn" disabled={busy} onClick={() => preview()}>放大预览</button>
        <button className="btn" disabled={busy} onClick={edit}>编辑信息</button>
        <button className="btn" disabled={busy} onClick={editSource}>{source.type === "svg" ? "查看源码" : "编辑链接"}</button>
      </div>
      <p className="whitespace-pre-wrap break-words">{meta.description || "暂无描述"}</p>
      <dl className="space-y-1 break-words text-muted">
        <div>用途 · {ART_ROLES[meta.role]}{meta.category ? " / " + meta.category : ""}</div>
        {meta.tags.length > 0 && <div>标签 · {meta.tags.join("、")}</div>}
        <div>当前修订 · v{current.number}</div>
        <div>素材 ID · <code className="select-all">{asset.id}</code></div>
        {meta.usage && <div>推荐用途 · {meta.usage}</div>}
        {meta.direction && <div>变换建议 · {meta.direction}</div>}
        {meta.aspectRatio !== undefined && <div>宽高比 · {meta.aspectRatio}</div>}
        {meta.dominantColor && <div>主要色调 · {meta.dominantColor}</div>}
        {meta.transparent !== undefined && <div>背景 · {meta.transparent ? "透明" : "不透明"}</div>}
      </dl>
      {source.type === "remote-image" ? <p className="break-all text-muted">{source.url ?? "尚未填写图床链接"}</p> :
        <div className="space-y-1 break-words text-muted">
          <h3 className="text-sm font-medium text-text">SVG 技术信息</h3>
          <p>{source.bytes.toLocaleString()} 字节 · {source.info.width ?? "未知宽度"} × {source.info.height ?? "未知高度"}</p>
          {source.info.viewBox && <p>viewBox · {source.info.viewBox.join(" ")}</p>}
          {source.info.aspectRatio && <p>解析宽高比 · {source.info.aspectRatio.toPrecision(4)}</p>}
          <p>SHA-256 · <code className="select-all break-all">{source.hash}</code></p>
          {source.info.features.length > 0 && <p>特性 · {source.info.features.join("、")}</p>}
          {source.info.colors.length > 0 && <p>颜色 · {source.info.colors.join("、")}</p>}
          <p>检测到的调色方式 · {source.info.palette.map((value) => ({ fixed: "固定颜色", currentColor: "currentColor", variables: "CSS 变量" }[value])).join("、") || "未知"}</p>
          {source.info.variables.length > 0 && <p>颜色变量 · {source.info.variables.join("、")}</p>}
          {source.info.diagnostics.length > 0 && <details open>
            <summary>安全与兼容性诊断</summary>
            <ul className="list-disc space-y-1 pl-4">{source.info.diagnostics.map((diagnostic) => <li key={diagnostic}>{diagnostic}</li>)}</ul>
            <p>预览可能与原件不同。可导出原始 SVG 检查。</p>
          </details>}
        </div>}
    </div>}
    {pane === "history" && <div className="space-y-2 text-xs">
      {asset.revisions.slice().reverse().map((revision) => <article key={revision.number} className="space-y-1 rounded border border-border p-2">
        <p className="font-medium">v{revision.number} · {revision.label}{revision.number === asset.current ? " · 当前" : ""}
          {pinned.has(revision.number) ? " · 固定引用" : ""}</p>
        <p className="text-muted">{new Date(revision.at).toLocaleString("zh-CN")}</p>
        <div className="flex flex-wrap gap-1">
          <button className="btn" onClick={() => preview(revision)}>预览</button>
          <button className="btn" disabled={busy} onClick={() => download(revision)}>导出</button>
          <button className="btn" disabled={busy} onClick={() => copy(revision)}>另存为素材</button>
          {revision.number !== asset.current && <>
            <button className="btn" disabled={busy} onClick={() => restore(revision)}>恢复为当前</button>
            <button className="btn" disabled={busy || pinned.has(revision.number)} onClick={() => remove(revision)}>删除修订</button>
          </>}
        </div>
      </article>)}
    </div>}
    {pane === "uses" && <div className="space-y-2 text-xs">
      {uses.length ? uses.map((use) => <p key={use.id}>
        {({ project: "美化工程", regex: "正则", "regex-group": "正则组", greeting: "开场白", character: "角色卡", preset: "预设" })[use.owner.kind]}
        {" · " + (use.owner.label || use.owner.id) + " · " + (use.asset.revision === undefined ? "跟随当前" : "固定 v" + use.asset.revision)}
      </p>) : <p className="text-muted">暂无引用。</p>}
    </div>}
  </>;
}

function ArtEditor({ editor, store, busy, error, close, saveAsset, saveFolder, batch, backup, restore }: {
  editor: Editor; store: BeautificationStore; busy: boolean; error: string; close(): void;
  saveAsset(value: Extract<Editor, { kind: "asset" }>): void; saveFolder(folder: ArtFolder): void;
  batch(ids: string[], update: (meta: ArtMeta) => ArtMeta): void;
  backup(scope: ArtBackupScope, history: "all" | "referenced"): void;
  restore(choice: RestoreChoice, contents: Extract<Editor, { kind: "restore" }>["backup"]): void;
}) {
  const [meta, setMeta] = useState(editor.kind === "asset" ? editor.meta : newArtMeta(""));
  const [text, setText] = useState(editor.kind === "asset" ? editor.text : editor.kind === "folder" ? editor.folder.name : "");
  const [destination, setDestination] = useState<string | null>(editor.kind === "folder" ? editor.folder.parentId : null);
  const [tagAction, setTagAction] = useState("add");
  const [choice, setChoice] = useState<RestoreChoice>("keep");
  const [history, setHistory] = useState<"all" | "referenced">("all");
  const analysis = useMemo(() => editor.kind === "restore" ? analyzeArtBackup(store, editor.backup) : undefined, [editor, store]);
  const title = editor.kind === "asset" ? editor.id ? editor.type === "svg" ? "查看和编辑 SVG 源码" :
    editor.type === "remote-image" ? "编辑图床链接" : "编辑素材信息" :
    editor.type === "svg" ? "粘贴 SVG 源码" : "添加图床素材" :
    editor.kind === "folder" ? editor.title : editor.kind === "move" ? "移动所选素材" :
    editor.kind === "tags" ? "管理所选素材的标签" : editor.kind === "preview" ? editor.asset.meta.name + " · 预览" :
    editor.kind === "backup" ? "导出美术资产备份" : "恢复美术资产备份";
  return <ArtDialog title={title} close={close} busy={busy}>
    {error && <p role="alert" className="mb-3 text-sm text-red-500">{error}</p>}
    {editor.kind === "preview" ? <div className="h-[60vh]"><ArtPreview asset={editor.asset} revision={editor.revision} enlarged /></div> :
      <form className="space-y-4 text-sm" onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (editor.kind === "asset") saveAsset({ ...editor, meta, text });
        else if (editor.kind === "folder") saveFolder({ ...editor.folder, name: text, parentId: destination });
        else if (editor.kind === "move") batch(editor.ids, (item) => ({ ...item, folderId: destination }));
        else if (editor.kind === "tags") {
          const tags = parseTags(text);
          batch(editor.ids, (item) => ({ ...item, tags: tagAction === "replace" ? tags : tagAction === "remove" ?
            item.tags.filter((tag) => !tags.includes(tag)) : [...new Set([...item.tags, ...tags])] }));
        } else if (editor.kind === "backup") backup(editor.scope, history);
        else if (editor.kind === "restore") restore(choice, editor.backup);
      }}>
        {editor.kind === "asset" && <>
          <ArtMetaFields value={meta} folders={store.folders} change={setMeta} />
          {editor.type === "remote-image" && <label className="grid gap-1">HTTPS 图床链接
            <input className="input" placeholder="可留空" maxLength={4096} value={text} onChange={(event) => setText(event.target.value)} />
          </label>}
          {editor.type === "svg" && <label className="grid gap-1">SVG 源码（保存为 UTF-8）
            <textarea className="input h-56 font-mono" spellCheck={false} value={text} required onChange={(event) => setText(event.target.value)} />
          </label>}
        </>}
        {editor.kind === "folder" && <label className="grid gap-1">文件夹名称
          <input className="input" required maxLength={120} value={text} onChange={(event) => setText(event.target.value)} />
        </label>}
        {(editor.kind === "folder" || editor.kind === "move") && <label className="grid gap-1">目标目录
          <select className="input" value={destination ?? ""} onChange={(event) => setDestination(event.target.value || null)}>
            <FolderOptions folders={store.folders} excluded={editor.kind === "folder" ? collectArtFolders(store.folders, editor.folder.id) : undefined} />
          </select>
        </label>}
        {editor.kind === "tags" && <>
          <label className="grid gap-1">批量标签操作<select className="input" value={tagAction} onChange={(event) => setTagAction(event.target.value)}>
            <option value="add">追加</option><option value="remove">移除</option><option value="replace">替换全部</option>
          </select></label>
          <label className="grid gap-1">标签（逗号分隔）<input className="input" value={text} maxLength={3900} onChange={(event) => setText(event.target.value)} /></label>
        </>}
        {editor.kind === "backup" && <label className="grid gap-1">备份修订范围
          <select className="input" value={history} onChange={(event) => setHistory(event.target.value as typeof history)}>
            <option value="all">完整修订历史</option>
            <option value="referenced">当前修订及被固定引用的修订</option>
          </select>
        </label>}
        {editor.kind === "restore" && analysis && <>
          <p>备份含 {editor.backup.store.assets.length} 个素材、{editor.backup.store.folders.length} 个目录、{editor.backup.store.uses.length} 条引用。</p>
          <p>可复用素材 {analysis.sameAssets} 项，内容相同但 ID 不同 {analysis.duplicateContents} 项，发现冲突 {analysis.conflicts.length} 项。</p>
          {analysis.conflicts.length > 0 && <ul className="max-h-44 list-disc overflow-auto pl-5">{analysis.conflicts.map((line, index) => <li key={index}>{line}</li>)}</ul>}
          <label className="grid gap-1">冲突处理<select className="input" value={choice} onChange={(event) => setChoice(event.target.value as RestoreChoice)}>
            <option value="keep">保留现有，跳过冲突素材与其备份引用</option>
            <option value="copy">将有冲突的素材导入为副本并重映射备份引用</option>
            <option value="update">显式更新冲突素材，保留现有历史和固定引用</option>
          </select></label>
        </>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "正在保存…" : editor.kind === "restore" ? "确认恢复" : editor.kind === "backup" ? "导出备份" : "保存"}</button>
      </form>}
  </ArtDialog>;
}
