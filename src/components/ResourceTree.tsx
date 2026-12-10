import { useDeferredValue, useId, useMemo, useState, type ReactNode } from "react";
import { indexResourceTree, treeDescendantKeys, type ResourceNode } from "./resourceTreeData";

export interface ResourceChannel {
  label: string;
  selected: ReadonlySet<string>;
  change(keys: string[], on: boolean): void;
  eligible?(key: string): boolean;
  batch?: boolean;
  describe?(node: ResourceNode, count: number): string;
  batchState?(node: ResourceNode, keys: string[]): boolean | "mixed" | undefined;
  changeBranch?(node: ResourceNode, keys: string[], on: boolean): void;
  aria?(node: ResourceNode): string;
  branchLabel?: string;
}

const pageSize = 80;

export function ResourceTree({ nodes, storageKey, label, channels, single, noneLabel, action, defaultExpanded = [] }: {
  nodes: readonly ResourceNode[];
  storageKey: string;
  label: string;
  channels?: ResourceChannel[];
  single?: { selected: string; change(key: string): void; eligible?(key: string): boolean };
  noneLabel?: string;
  defaultExpanded?: readonly string[];
  action?(node: ResourceNode): ReactNode;
}) {
  const radioName = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("stcm.tree." + storageKey) ?? "{}") ?? {}; }
    catch { return {}; }
  });
  const [search, setSearch] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const term = useDeferredValue(search.trim().toLocaleLowerCase());
  const tree = useMemo(() => indexResourceTree(nodes), [nodes]);
  const selected = new Set([...(single?.selected ? [single.selected] : []),
    ...(channels ?? []).flatMap((channel) => [...channel.selected])]);
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    const paths = new Map<string, string[]>();
    for (const { node, path } of tree.rows) {
      if (!node.key) continue;
      counts.set(node.label, (counts.get(node.label) ?? 0) + 1);
      const same = paths.get(path);
      if (same) same.push(node.id);
      else paths.set(path, [node.id]);
    }
    return { counts, paths };
  }, [tree]);

  const filtered = term || selectedOnly ? new Set<string>() : undefined;
  if (filtered) {
    for (const { node, path } of tree.rows) {
      if (selectedOnly && (!node.key || !selected.has(node.key))) continue;
      if (term && !(path + " " + (node.search ?? "")).toLocaleLowerCase().includes(term)) continue;
      for (let id: string | undefined = node.id; id && !filtered.has(id); id = tree.byId.get(id)?.parent) filtered.add(id);
    }
  }
  const isOpen = (id: string, depth: number) => Boolean(filtered || (expanded[id] ?? (depth === 0 || defaultExpanded.includes(id))));
  function remember(next: Record<string, boolean>) {
    setExpanded(next);
    setPage(0);
    try { localStorage.setItem("stcm.tree." + storageKey, JSON.stringify(next)); } catch { /* Selection remains usable. */ }
  }
  let collapsedDepth = Infinity;
  const visible = tree.rows.filter(({ node, depth, branch }) => {
    if (depth > collapsedDepth) return false;
    collapsedDepth = Infinity;
    if (filtered && !filtered.has(node.id)) return false;
    if (branch && !isOpen(node.id, depth)) collapsedDepth = depth;
    return true;
  });
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  return <section className="space-y-2 text-xs" aria-label={label}>
    <div className="flex flex-wrap items-center gap-2">
      <input className="input min-w-36 flex-1" aria-label={label} placeholder="搜索名称或完整路径" value={search}
        onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
      <button type="button" className="btn" disabled={!!filtered} onClick={() =>
        remember(Object.fromEntries(tree.rows.filter(({ branch }) => branch).map(({ node }) => [node.id, true])))}>全部展开</button>
      <button type="button" className="btn" disabled={!!filtered} onClick={() =>
        remember(Object.fromEntries(tree.rows.filter(({ branch }) => branch).map(({ node }) => [node.id, false])))}>全部折叠</button>
      <label className="flex items-center gap-1"><input type="checkbox" checked={selectedOnly} onChange={(event) => {
        setSelectedOnly(event.target.checked); setPage(0);
      }} />仅显示已选</label>
      <span>已选 {selected.size} 项</span>
    </div>
    <ul className="max-h-[42vh] space-y-1 overflow-auto rounded border border-border p-2">
      {single && noneLabel && (!selectedOnly || !single.selected) && !term && <li>
        <label className="flex items-center gap-2"><input type="radio" name={radioName} checked={!single.selected}
          onChange={() => single.change("")} />{noneLabel}</label>
      </li>}
      {visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(({ node, depth, path, branch }) => {
        const open = isOpen(node.id, depth);
        const leafKey = node.key;
        const duplicatePath = labels.paths.get(path);
        const visiblePath = duplicatePath && duplicatePath.length > 1
          ? path + "（同目录第 " + (duplicatePath.indexOf(node.id) + 1) + " 项）" : path;
        const displayPath = leafKey && (term || (labels.counts.get(node.label) ?? 0) > 1);
        const descendants = branch && channels?.some(({ batch }) => batch) ? treeDescendantKeys(tree, node.id) : [];
        return <li key={node.id} title={visiblePath} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded py-1 hover:bg-panel-2"
          style={{ paddingInlineStart: Math.min(depth, 12) * 12 }}>
          {branch && <button type="button" className="btn btn-ghost !px-1" disabled={!!filtered}
            aria-expanded={open} aria-label={(open ? "折叠 " : "展开 ") + path}
            onClick={() => remember({ ...expanded, [node.id]: !open })}>{open ? "▾" : "▸"}</button>}
          {single && leafKey && (single.eligible?.(leafKey) ?? true)
            ? <label className="min-w-0 flex-1 break-words"><input type="radio" name={radioName} checked={single.selected === leafKey}
              onChange={() => single.change(leafKey)} /> {node.label}
              {displayPath && <small className="block text-muted">{visiblePath}</small>}</label>
            : <span className="min-w-0 flex-1 break-words">{node.label}
              {displayPath && <small className="block text-muted">{visiblePath}</small>}
            </span>}
          {channels?.map((channel) => {
            const key = leafKey && (channel.eligible?.(leafKey) ?? true) ? leafKey : undefined;
            const keys = channel.batch ? descendants.filter((id) => channel.eligible?.(id) ?? true) : [];
            const count = keys.filter((id) => channel.selected.has(id)).length;
            const customState = channel.batchState?.(node, keys);
            const state = customState ?? (keys.length > 0 && (count === keys.length || count > 0 && "mixed"));
            return <div className="flex items-center gap-2" key={channel.label}>
              {key && <label className="flex items-center gap-1">
                <input type="checkbox" checked={channel.selected.has(key)} aria-label={channel.aria?.(node) ?? channel.label + " " + node.label}
                  onChange={(event) => channel.change([key], event.target.checked)} />{channel.label}
              </label>}
              {(keys.length > 0 || customState !== undefined) && <label className="flex items-center gap-1"
                title={channel.describe?.(node, keys.length) ?? "一次性选择当前目录中的资源"}>
                <input type="checkbox" checked={state === true} aria-checked={state} ref={(input) => { if (input) input.indeterminate = state === "mixed"; }}
                  aria-label={channel.label + "目录 " + path + "（" + keys.length + " 项）"}
                  onChange={(event) => channel.changeBranch ? channel.changeBranch(node, keys, event.target.checked)
                    : channel.change(keys, event.target.checked)} />{channel.branchLabel ?? channel.label + "目录"}（{keys.length}）
              </label>}
            </div>;
          })}
          {action?.(node)}
        </li>;
      })}
      {!visible.length && <li className="p-1 text-muted">暂无匹配资源。</li>}
    </ul>
    {pages > 1 && <div className="flex items-center justify-between">
      <button type="button" className="btn" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
      <span>{currentPage + 1} / {pages} 页 · {visible.length} 项</span>
      <button type="button" className="btn" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>下一页</button>
    </div>}
  </section>;
}
