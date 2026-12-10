import { useState } from "react";
import type { CharacterCard } from "../../types/character";
import type { RegexAssociation, RegexLibrary, RegexResource } from "../../types/regex";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { cardRegexAssociations, getEmbeddedRegex, hasEditableEmbeddedRegex, packageCharacterRegex, type PackagedRegex, type RegexPackagingSelection } from "./characterRegex";
import { copyRegexResource, orderedRegexResources } from "./regexData";
import { RegexAssociationOrder, RegexAssociationPicker, RegexExportOrder } from "./RegexAssociationPicker";
import { isRegexScript } from "../../sillytavern/regex";

export function CardRegexAssociations({ card, library, ready, extract, save, edit, test }: {
  card: CharacterCard;
  library: RegexLibrary;
  ready: boolean;
  extract(): void;
  save(associations: RegexAssociation[], copies: RegexResource[]): void;
  edit(id: string): void;
  test(): void;
}) {
  const original = getEmbeddedRegex(card);
  const extractable = original.filter(isRegexScript).length;
  const associations = cardRegexAssociations(card) ?? [];
  const hasEditable = hasEditableEmbeddedRegex(card, library);
  const live = new Set(library.entries.map(({ id }) => id));
  const missing = card.embeddedRegexIds?.some((id) => id && !live.has(id));
  return <EmbeddedRegexAssociations label="角色卡" library={library} ready={ready} associations={associations}
    originalCount={original.length} canExtract={extractable > 0 && (!hasEditable || Boolean(missing))}
    status={hasEditable ? (missing ? "部分来源失效" : "已有编辑版") : original.length ? "仅保留原内嵌数据" : ""}
    pack={(draft, selection) => packageCharacterRegex(card, draft, selection)} {...{ extract, save, edit, test }} />;
}

export function EmbeddedRegexAssociations({ label, library, ready, associations, originalCount, canExtract, status,
  pack, extract, save, edit, test }: {
  label: string;
  library: RegexLibrary;
  ready: boolean;
  associations: RegexAssociation[];
  originalCount: number;
  canExtract: boolean;
  status: string;
  pack(library: RegexLibrary, selection?: RegexPackagingSelection): PackagedRegex;
  extract(): void;
  save(associations: RegexAssociation[], copies: RegexResource[]): void;
  edit(id: string): void;
  test(): void;
}) {
  const [open, setOpen] = useState(false);
  const { rows } = pack(library);
  return (
    <section className="card space-y-2 p-3">
      <h2 className="text-sm font-semibold">{label}正则</h2>
      <p className="text-xs text-muted">设置随{label}导出的正则及顺序，也可以用这个顺序在工作台测试。</p>
      <p className="text-xs text-muted">
        原内嵌 {originalCount} 条 · 已关联 {rows.filter(({ resourceId }) => resourceId !== undefined).length} 条
        {" · 默认导出 " + rows.length + " 条"}
        {status && " · " + status}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!ready} onClick={() => setOpen(true)}>管理正则关联</button>
        <button className="btn" disabled={!ready || !rows.length} onClick={test}>测试{label}正则</button>
        {canExtract && <button className="btn" disabled={!ready}
          onClick={extract}>提取内嵌正则</button>}
      </div>
      {associations.length > 0 && <>
        <h3 className="text-xs font-medium">关联执行顺序</h3>
        <RegexAssociationOrder library={library} associations={associations} />
      </>}
      {rows.length > 0 && <>
        <h3 className="text-xs font-medium">最终导出顺序</h3>
        <RegexExportOrder rows={rows} onEdit={edit} />
      </>}
      {open && <AssociationDialog label={label} initial={associations} pack={pack} library={library} close={() => setOpen(false)}
        save={(next, copies) => { save(next, copies); setOpen(false); }} />}
    </section>
  );
}

function AssociationDialog({ label, initial, pack, library, close, save }: {
  label: string;
  initial: RegexAssociation[];
  pack(library: RegexLibrary, selection: RegexPackagingSelection): PackagedRegex;
  library: RegexLibrary;
  close(): void;
  save(associations: RegexAssociation[], copies: RegexResource[]): void;
}) {
  const [associations, setAssociations] = useState(initial);
  const [copies, setCopies] = useState<RegexResource[]>([]);
  const draft = { ...library, entries: [...library.entries, ...copies] };
  const { rows } = pack(draft, { mode: "associated", associations });
  return (
    <WorldBookDialog title={"管理" + label + "正则"} close={close} wide>
      <div className="space-y-3">
        <p className="text-xs text-muted">跟随整组适合以后同步组的成员与顺序。逐条选用会共享单条正则的内容。复制一份适合只为当前资源改动。重复选中的正则只按第一次出现的位置写入。</p>
        <RegexAssociationPicker storageKey={"association:" + label} library={draft} associations={associations} onChange={setAssociations} onCopy={(sources) => {
          const created = orderedRegexResources(draft, sources).map(copyRegexResource);
          setCopies([...copies, ...created]);
          setAssociations([...associations, ...created.map(({ id }): RegexAssociation => ({ kind: "script", id, copied: true }))]);
        }} />
        <h3 className="text-xs font-medium" aria-live="polite">最终导出顺序 · {rows.length} 条</h3>
        <RegexExportOrder rows={rows} />
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={close}>取消</button>
          <button className="btn btn-primary" onClick={() =>
            save(associations, copies.filter(({ id }) => associations.some((ref) => ref.kind === "script" && ref.id === id)))}>
            保存关联
          </button>
        </div>
      </div>
    </WorldBookDialog>
  );
}
