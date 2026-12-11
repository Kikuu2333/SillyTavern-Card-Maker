import { useEffect, useRef, useState, type ReactNode } from "react";
import { ART_ROLES, folderPath, type ArtFolder, type ArtMeta, type ArtRole } from "./model";

export function ArtDialog({ title, children, close, busy }: { title: string; children: ReactNode; close(): void; busy: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}
    className="m-auto max-h-[90vh] w-[min(54rem,95vw)] overflow-auto rounded-lg border border-border bg-panel p-5 text-text shadow-xl backdrop:bg-black/55">
    <header className="mb-4 flex items-center justify-between gap-4">
      <h2 className="text-base font-semibold">{title}</h2><button type="button" className="btn" disabled={busy} onClick={close}>关闭</button>
    </header>
    {children}
  </dialog>;
}
export function FolderOptions({ folders, excluded }: { folders: ArtFolder[]; excluded?: Set<string> }) {
  return <><option value="">未分类／根目录</option>{folders.filter(({ id }) => !excluded?.has(id)).map(({ id }) =>
    <option key={id} value={id}>{folderPath(folders, id)}</option>)}</>;
}
export const parseTags = (value: string) => [...new Set(value.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean))];

export function ArtMetaFields({ value, folders, change }: { value: ArtMeta; folders: ArtFolder[]; change(value: ArtMeta): void }) {
  const [tags, setTags] = useState(value.tags.join("，"));
  const set = <K extends keyof ArtMeta>(key: K, item: ArtMeta[K]) => change({ ...value, [key]: item });
  return <div className="grid gap-3 text-sm sm:grid-cols-2">
    <label className="grid gap-1">名称<input className="input" value={value.name} required maxLength={160}
      onChange={(event) => set("name", event.target.value)} /></label>
    <label className="grid gap-1">文件夹<select className="input" value={value.folderId ?? ""} onChange={(event) => set("folderId", event.target.value || null)}>
      <FolderOptions folders={folders} />
    </select></label>
    <label className="grid gap-1 sm:col-span-2">描述<textarea className="input min-h-20" maxLength={8000}
      value={value.description} onChange={(event) => set("description", event.target.value)} /></label>
    <label className="grid gap-1">素材用途<select className="input" value={value.role} onChange={(event) => set("role", event.target.value as ArtRole)}>
      {Object.entries(ART_ROLES).map(([role, name]) => <option value={role} key={role}>{name}</option>)}
    </select></label>
    <label className="grid gap-1">自定义类别<input className="input" maxLength={120} value={value.category}
      onChange={(event) => set("category", event.target.value)} /></label>
    <label className="grid gap-1 sm:col-span-2">标签（逗号分隔）<input className="input" value={tags} maxLength={3900}
      onChange={(event) => { setTags(event.target.value); set("tags", parseTags(event.target.value)); }} /></label>
    <label className="grid gap-1">宽高比<input className="input" type="number" step="any" min=".1" max="10" placeholder="自动或按用途"
      value={value.aspectRatio ?? ""} onChange={(event) => set("aspectRatio", Number(event.target.value) || undefined)} /></label>
    <label className="grid gap-1">主要色调（#RRGGBB）<input className="input" pattern="#[0-9A-Fa-f]{6}"
      placeholder="#778397" value={value.dominantColor ?? ""} onChange={(event) => set("dominantColor", event.target.value || undefined)} /></label>
    <label className="grid gap-1">透明背景<select className="input" value={value.transparent === undefined ? "" : String(value.transparent)}
      onChange={(event) => set("transparent", event.target.value === "" ? undefined : event.target.value === "true")}>
      <option value="">未知</option><option value="true">透明</option><option value="false">不透明</option>
    </select></label>
    <label className="grid gap-1">推荐用途<input className="input" maxLength={2000} value={value.usage}
      onChange={(event) => set("usage", event.target.value)} /></label>
    <label className="grid gap-1 sm:col-span-2">变换建议<input className="input" maxLength={2000} value={value.direction}
      onChange={(event) => set("direction", event.target.value)} /></label>
  </div>;
}
