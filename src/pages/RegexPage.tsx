import { usePresetCtx } from "../features/preset/presetContext";
import type { SimulationEvidence } from "../features/simulation/simulation";
import type { useSimulation } from "../features/simulation/useSimulation";
import { lazy, Suspense, useDeferredValue, useMemo, useState, type DragEvent } from "react";
import { BatchExportDialog } from "../components/BatchExportDialog";
import type { FolderId, WorldBookFolder } from "../types/worldbook";
import { regexJson, readRegexJson } from "../sillytavern/regex";
import { exportTextFile, importTextFile } from "../utils/fileio";
import { genId } from "../utils/id";
import { useCharacterCtx } from "../features/character/characterContext";
import { FolderActions, formatFolderPath, type FolderAction } from "../features/worldbook/WorldBookDialog";
import { addFolder, deleteFolder, indexWorldBook, moveEntries, moveFolder, renameFolder, reorderEntry, reorderFolder } from "../features/worldbook/folders";
import type { RegexAiSelection } from "../features/regex/regexAiOperations";
import type { useRegexWorkbench } from "../features/regex/useRegexWorkbench";
import type { WorkbenchReference } from "../features/regex/RegexWorkbench";
import { ScriptProtocols } from "../features/protocol/ProtocolAssociations";
import { RegexGroups } from "../features/regex/RegexGroups";
import { cardRegexAssociations, regexImpactCardNames } from "../features/regex/characterRegex";
import { regexLabel } from "../features/regex/RegexPicker";
import { useRegexLibrary } from "../features/regex/regexContext";
import {
  copyRegexResource, createRegexResource, matchesRegexSearch, mergeRegexLibrary, readRegexLibraryBackup,
  regexBatchFiles, regexLibraryBackup, removeRegexResources, reorderIds, updateRegexResource,
} from "../features/regex/regexData";

const Simulation = lazy(() => import("../features/simulation/SimulationPanel").then((module) => ({ default: module.SimulationPanel })));
const Workbench = lazy(() => import("../features/regex/RegexWorkbench").then((module) => ({ default: module.RegexWorkbench })));
const RegexEditor = lazy(() => import("../features/regex/RegexEditor"));
const folderDragType = "application/x-stcm-regex-folder";
const entryDragType = "application/x-stcm-regex-entry";

export default function RegexPage({ requestedId, onSelect, work, workspaceView, active, setWorkspaceView, refer, referProtocol, onPrecision, aiOpen, toggleAi, simulation, simOpen, openSimulation, repair }: {
  requestedId?: string;
  onSelect(id?: string): void;
  work: ReturnType<typeof useRegexWorkbench>;
  workspaceView: boolean;
  active: boolean;
  setWorkspaceView(value: boolean): void;
  refer(value: WorkbenchReference): void;
  referProtocol(value: WorkbenchReference): void;
  onPrecision(selection: RegexAiSelection): void;
  aiOpen: boolean;
  toggleAi(): void;
  simulation: ReturnType<typeof useSimulation>;
  simOpen: boolean;
  openSimulation(groupId?: string): void;
  repair(evidence: SimulationEvidence): void;
}) {
  const { library, ready, error: saveError, updateLibrary } = useRegexLibrary();
  const { cards } = useCharacterCtx();
  const { presets } = usePresetCtx();
  const [folderId, setFolderId] = useState<FolderId>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dropHint, setDropHint] = useState<{ id: string; edge: "before" | "after" | "inside" }>();
  const [query, setQuery] = useState("");
  const [folderAction, setFolderAction] = useState<FolderAction>();
  const [groupOpen, setGroupOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const term = useDeferredValue(query.trim().toLocaleLowerCase());
  const searchingEntries = useDeferredValue(library.entries);
  const index = useMemo(() => indexWorldBook(library), [library.folders, library.entries]);
  const resource = requestedId ? index.entriesById.get(requestedId) : undefined;
  const scope = folderId !== null && !index.foldersById.has(folderId) ? null : folderId;
  const entries = useMemo(() => term
    ? searchingEntries.filter((entry) => matchesRegexSearch(entry, term))
    : index.displayEntries(scope), [index, searchingEntries, scope, term]);
  const picked = library.entries.filter(({ id }) => selected.has(id));
  const actions = picked.length ? picked : resource ? [resource] : [];
  const actionIds = new Set(actions.map(({ id }) => id));

  if (!ready) return <p className="p-4 text-sm text-muted">正在读取正则资源库…</p>;

  const impact = (ids: ReadonlySet<string>, changedGroupIds: ReadonlySet<string> = new Set()) => {
    const affectedGroups = library.groups.filter((group) => changedGroupIds.has(group.id) || group.scriptIds.some((id) => ids.has(id)));
    const groupIds = new Set([...changedGroupIds, ...affectedGroups.map(({ id }) => id)]);
    const affectedCards = (cards ?? []).filter((card) => cardRegexAssociations(card)?.some((ref) =>
      (ref.kind === "group" ? groupIds : ids).has(ref.id)));
    const affectedPresets = (presets ?? []).filter(({ regexAssociations }) => regexAssociations?.some((ref) =>
      (ref.kind === "group" ? groupIds : ids).has(ref.id)));
    return [
      affectedPresets.length > 0 && "预设 " + affectedPresets.map(({ name }) => name || "未命名预设").join("、") + "。",
      affectedCards.length > 0 && "角色卡 " + regexImpactCardNames(affectedCards) + "。",
      affectedGroups.length > 0 && "正则组 " + affectedGroups.map((group) => group.name).join("、") + "。",
    ].filter(Boolean).join(" ");
  };

  const addRegex = (destination = scope) => {
    const created = createRegexResource(undefined, destination);
    updateLibrary((current) => ({ ...current, entries: [...current.entries, created] }));
    setFolderId(destination);
    setQuery("");
    onSelect(created.id);
    setSelected(new Set());
  };

  const runFileAction = (operation: () => Promise<void>) => {
    setError("");
    setNotice("");
    void operation().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const importRegex = () => runFileAction(async () => {
    const file = await importTextFile(["json"]);
    if (!file) return;
    const imported = readRegexJson(file.text).map((script) => createRegexResource(script, scope));
    updateLibrary((current) => ({ ...current, entries: [...current.entries, ...imported] }));
    onSelect(imported[0].id);
    setQuery("");
    setSelected(new Set());
    setNotice("已导入 " + imported.length + " 条正则。");
  });

  const exportRegex = () => runFileAction(async () => {
    const [first] = actions;
    if (!first) return;
    const name = actions.length === 1 ? regexBatchFiles([first])[0].name : "regex-scripts";
    await exportTextFile(name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_") + ".json",
      regexJson(actions.map(({ script }) => script)), ["json"], true);
  });

  const remove = () => {
    if (!actionIds.size || !window.confirm(
      "删除 " + actionIds.size + " 条正则？" + impact(actionIds) +
      " 已从角色卡或预设提取的脚本可回退到原内嵌数据。",
    )) return;
    updateLibrary((current) => removeRegexResources(current, actionIds));
    if (resource && actionIds.has(resource.id)) onSelect();
    setSelected(new Set());
  };

  const setDisabled = (disabled: boolean) => {
    const affects = impact(actionIds);
    if (affects && !window.confirm("将更新共享正则的启用状态。" + affects)) return;
    updateLibrary((current) => ({
      ...current,
      entries: current.entries.map((entry) => actionIds.has(entry.id)
        ? { ...entry, script: { ...entry.script, disabled } } : entry),
    }));
  };

  function allowDrop(event: DragEvent) {
    if (Array.from(event.dataTransfer.types).some((type) => type === folderDragType || type === entryDragType)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  }

  function folderDropEdge(event: DragEvent) {
    if (!Array.from(event.dataTransfer.types).includes(folderDragType)) return "inside";
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientY - bounds.top) / bounds.height;
    return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
  }

  function drop(event: DragEvent, destination: FolderId, target?: WorldBookFolder) {
    const folder = event.dataTransfer.getData(folderDragType);
    const entry = event.dataTransfer.getData(entryDragType);
    if (!folder && !entry) return;
    event.preventDefault();
    event.stopPropagation();
    setDropHint(undefined);
    if (folder && target) {
      const edge = folderDropEdge(event);
      if (edge !== "inside") {
        const siblings = index.children.get(target.parentId) ?? [];
        const position = siblings.findIndex(({ id }) => id === target.id);
        const beforeId = edge === "before" ? target.id : siblings[position + 1]?.id ?? null;
        updateLibrary((current) => moveFolder(current, folder, target.parentId, beforeId));
        return;
      }
    }
    if (folder) updateLibrary((current) => moveFolder(current, folder, destination));
    else updateLibrary((current) => moveEntries(current, selected.has(entry) ? selected : new Set([entry]), destination));
  }

  const changeGlobalOrder = (delta: -1 | 1) => {
    if (!resource) return;
    updateLibrary((current) => {
      const byId = new Map(current.entries.map((entry) => [entry.id, entry]));
      return { ...current, entries: reorderIds(current.entries.map(({ id }) => id), resource.id, delta).map((id) => byId.get(id)!) };
    });
  };
  const globalPosition = resource ? library.entries.indexOf(resource) : -1;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-4 py-2">
        <button className={"btn " + (workspaceView ? "" : "btn-primary")} onClick={() => setWorkspaceView(false)}>正则编辑</button>
        <button className={"btn " + (workspaceView ? "btn-primary" : "")} title="测试匹配、预览美化或验证输出协议"
          onClick={() => setWorkspaceView(true)}>测试工作台</button>
        <button className="btn" aria-expanded={aiOpen} onClick={toggleAi}>AI 创作</button>
        <button className="btn" onClick={() => { addRegex(); setWorkspaceView(false); }}>+ 新建正则</button>
        <button className="btn" onClick={importRegex}>导入正则 JSON</button>
        <button className="btn" disabled={!actions.length} onClick={exportRegex}>导出正则 JSON</button>
        <button className="btn" disabled={!actions.length} onClick={() => setBatchOpen(true)}>批量导出文件</button>
        <button className="btn" onClick={() => setGroupOpen(true)}>正则组管理</button>
        <button className="btn" onClick={() => runFileAction(async () => {
          await exportTextFile("regex-library.stcm.json", regexLibraryBackup(library), ["json"], true);
        })}>备份正则库</button>
        <button className="btn" onClick={() => runFileAction(async () => {
          const file = await importTextFile(["json"]);
          if (!file) return;
          const backup = readRegexLibraryBackup(file.text);
          const collisions = new Set(backup.entries.map(({ id }) => id));
          const currentGroups = new Map(library.groups.map((group) => [group.id, group]));
          const changedGroups = backup.groups.filter(({ id, name, scriptIds }) => {
            const before = currentGroups.get(id);
            return !before || name !== before.name || scriptIds.length !== before.scriptIds.length ||
              scriptIds.some((scriptId, index) => scriptId !== before.scriptIds[index]);
          });
          const affects = impact(collisions, new Set(changedGroups.map(({ id }) => id)));
          if (!window.confirm("恢复正则库备份时，同一 ID 的脚本和组将使用备份版本。" + affects)) return;
          updateLibrary((current) => mergeRegexLibrary(current, backup));
          setNotice("已恢复 " + backup.entries.length + " 条正则及其分组和文件夹。");
        })}>恢复备份</button>
      </div>
      {(error || saveError || work.error) && <p role="alert" className="border-b border-border px-4 py-2 text-xs text-danger">{error || saveError || work.error}</p>}
      {notice && <p role="status" className="border-b border-border px-4 py-2 text-xs text-muted">{notice}</p>}
      {simOpen && <Suspense fallback={<p className="p-3 text-xs text-muted">正在载入模拟 RP…</p>}>
        <Simulation visible={active} simulation={simulation} work={work} close={() => setWorkspaceView(true)} repair={repair} />
      </Suspense>}
      {!simOpen && <div className="border-b border-border px-4 py-2">
        <button className="btn" onClick={() => openSimulation()}>模拟 RP</button>
      </div>}
      <div className={workspaceView || simOpen ? "hidden" : "flex min-h-0 flex-1"}>
        <aside className="flex w-[32%] min-w-64 max-w-sm shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-panel p-3">
          <input className="input" aria-label="搜索正则库" placeholder="搜索名称、表达式或替换内容"
            value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="space-y-1" aria-label="正则文件夹">
            <div className="flex gap-1">
              <button className={"btn min-w-0 flex-1 truncate text-left " + (scope === null ? "bg-panel-2 font-semibold" : "")}
                onDragOver={allowDrop} onDrop={(event) => drop(event, null)}
                onClick={() => { setFolderId(null); setQuery(""); }}>根目录</button>
              <button className="btn" onClick={() => setFolderAction({ kind: "create", parentId: scope })}>+ 文件夹</button>
            </div>
            {Array.from(index.walk(null, (id) => !collapsed.has(id)), ({ folder, depth }) => (
              <div key={folder.id} className={"flex min-w-0 items-center gap-1 border-y border-transparent " +
                (dropHint?.id !== folder.id ? "" : {
                  before: "border-t-accent", after: "border-b-accent", inside: "bg-panel-2",
                }[dropHint.edge])} style={{ paddingLeft: Math.min(80, depth * 12) }}
                onDragOver={(event) => {
                  allowDrop(event);
                  if (!event.defaultPrevented) return;
                  const edge = folderDropEdge(event);
                  if (dropHint?.id !== folder.id || dropHint.edge !== edge) setDropHint({ id: folder.id, edge });
                }}
                onDragLeave={(event) => {
                  if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropHint(undefined);
                }}
                onDrop={(event) => drop(event, folder.id, folder)}>
                <button className="btn" aria-label={(collapsed.has(folder.id) ? "展开 " : "折叠 ") + folder.name}
                  disabled={!index.children.get(folder.id)?.length} onClick={() => setCollapsed((before) => {
                    const after = new Set(before);
                    if (!after.delete(folder.id)) after.add(folder.id);
                    return after;
                  })}>{collapsed.has(folder.id) ? "▸" : "▾"}</button>
                <button draggable className={"btn min-w-0 flex-1 truncate text-left " + (scope === folder.id ? "bg-panel-2 font-semibold" : "")}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(folderDragType, folder.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDropHint(undefined)}
                  onClick={() => { setFolderId(folder.id); setQuery(""); }} title={formatFolderPath(index.folderPath(folder.id))}>
                  {folder.name} · {index.counts.get(folder.id)?.entries ?? 0}
                </button>
                <button className="btn" aria-label={"管理文件夹 " + folder.name}
                  onClick={() => setFolderAction({ kind: "manage", id: folder.id })}>⋯</button>
              </div>
            ))}
          </div>
          <div className="space-y-2 border-t border-border pt-2">
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="mr-auto text-muted">已选 {picked.length} 条</span>
              <button className="btn" disabled={!entries.length || entries.every(({ id }) => selected.has(id))}
                onClick={() => setSelected((previous) => new Set([...previous, ...entries.map(({ id }) => id)]))}>全选当前列表</button>
              <button className="btn" disabled={!picked.length} onClick={() => setSelected(new Set())}>清空选择</button>
            </div>
            <div className="flex flex-wrap gap-1">
              <button className="btn" disabled={!actions.length} onClick={() => setDisabled(false)}>启用</button>
              <button className="btn" disabled={!actions.length} onClick={() => setDisabled(true)}>禁用</button>
              <button className="btn" disabled={!actions.length}
                onClick={() => setFolderAction({ kind: "moveEntries", ids: actionIds })}>移动</button>
              <button className="btn" disabled={!actions.length} onClick={() => {
                const copies = actions.map(copyRegexResource);
                updateLibrary((current) => ({ ...current, entries: [...current.entries, ...copies] }));
                setSelected(new Set());
                onSelect(copies[0].id);
                setFolderId(copies[0].folderId);
                setQuery("");
              }}>复制</button>
              <button className="btn text-danger" disabled={!actions.length} onClick={remove}>删除</button>
            </div>
          </div>
          <ul aria-label="正则列表" className="space-y-1">
            {!entries.length && <li className="text-xs text-muted">{term ? "未找到匹配项。" : "此目录还没有正则。"}</li>}
            {entries.map(({ id, folderId: entryFolder, script }) => (
              <li key={id} className={"flex min-w-0 items-center gap-2 rounded p-1 " + (resource?.id === id ? "bg-panel-2" : "")}>
                <input type="checkbox" aria-label={"选择 " + regexLabel(script.scriptName)} checked={selected.has(id)}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(id);
                    else next.delete(id);
                    setSelected(next);
                  }} />
                <button className="min-w-0 flex-1 text-left text-sm" draggable onDragStart={(event) => {
                  event.dataTransfer.setData(entryDragType, id);
                  event.dataTransfer.effectAllowed = "move";
                }} onDragEnd={() => setDropHint(undefined)} onClick={() => onSelect(id)}>
                  <span className="block truncate">{regexLabel(script.scriptName)}{script.disabled && "（禁用）"}</span>
                  {term && <span className="block truncate text-xs text-muted">{formatFolderPath(index.folderPath(entryFolder))}</span>}
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="min-w-0 flex-1 overflow-y-auto p-4">
          {resource ? <>
            <div className="mx-auto mb-3 flex max-w-5xl flex-wrap items-center gap-2">
              <span className="mr-auto text-xs text-muted">
                {formatFolderPath(index.folderPath(resource.folderId))} · 库执行顺序 {globalPosition + 1} / {library.entries.length}
              </span>
              <button className="btn" disabled={globalPosition <= 0} onClick={() => changeGlobalOrder(-1)}>执行顺序上移</button>
              <button className="btn" disabled={globalPosition >= library.entries.length - 1} onClick={() => changeGlobalOrder(1)}>执行顺序下移</button>
            </div>
            <ScriptProtocols key={resource.id} resource={resource} change={(protocolBindings) => updateLibrary((current) => ({
              ...current, entries: current.entries.map((entry) => entry.id === resource.id ? { ...entry, protocolBindings } : entry),
            }))} />
            <Suspense fallback={<p className="text-sm text-muted">正在加载正则编辑器…</p>}>
              <RegexEditor key={resource.id} resource={resource} impact={impact(new Set([resource.id]))} onPrecision={onPrecision}
                onChange={(patch) => updateLibrary((current) => updateRegexResource(current, resource.id, patch), "debounce")}
                onSamples={(samples) => updateLibrary((current) => ({
                  ...current,
                  entries: current.entries.map((entry) => entry.id === resource.id ? { ...entry, samples } : entry),
                }))} />
            </Suspense>
          </> : <p className="text-sm text-muted">选择或新建正则以编辑和测试。</p>}
        </div>
      </div>
      {work.ready && <Suspense fallback={workspaceView ? <p className="m-4 text-sm text-muted">正在加载测试工作台…</p> : null}>
        <Workbench work={work} library={library} cards={cards ?? []} visible={workspaceView && !simOpen} active={active} refer={refer} referProtocol={referProtocol} />
      </Suspense>}
      {folderAction && <FolderActions action={folderAction} index={index} close={() => setFolderAction(undefined)}
        entryLabel="正则" setAction={setFolderAction}
        create={(name, parentId) => {
          const id = genId();
          updateLibrary((current) => addFolder(current, { id, name, parentId }));
          setFolderId(id);
          setCollapsed((previous) => new Set([...previous].filter((item) => item !== parentId)));
        }}
        rename={(id, name) => updateLibrary((current) => renameFolder(current, id, name))}
        moveFolder={(id, destination) => updateLibrary((current) => moveFolder(current, id, destination))}
        moveEntries={(ids, destination) => updateLibrary((current) => moveEntries(current, ids, destination))}
        remove={(id, mode) => {
          const removed = new Set(index.entriesInFolder(id, true).map((entry) => entry.id));
          const affects = mode === "recursive" && impact(removed);
          if (affects && !window.confirm("删除将影响共享正则。" + affects)) return;
          updateLibrary((current) => {
            const next = deleteFolder(current, id, mode);
            return mode === "recursive" ? removeRegexResources(next, removed) : next;
          });
        }}
        reorder={(id, delta) => updateLibrary((current) => reorderFolder(current, id, delta))}
        reorderEntry={(id, direction) => updateLibrary((current) => reorderEntry(current, id, direction))}
        addEntry={addRegex} />}
      {groupOpen && <RegexGroups onClose={() => setGroupOpen(false)} simulate={openSimulation} />}
      {batchOpen && <BatchExportDialog title="批量导出独立正则文件" count={actions.length}
        makeFiles={() => regexBatchFiles(actions)} onClose={() => setBatchOpen(false)} />}
    </div>
  );
}
