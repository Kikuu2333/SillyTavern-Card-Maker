import { useState } from "react";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexResource } from "../../types/regex";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { getEmbeddedRegex, hasEditableEmbeddedRegex, packageCharacterRegex } from "./characterRegex";
import { copyRegexResource, orderedRegexResources } from "./regexData";
import { regexLabel, RegexOrder, RegexPicker } from "./RegexPicker";
import { isRegexScript } from "../../sillytavern/regex";

export function CardRegexAssociations({ card, library, ready, extract, save, edit }: {
  card: CharacterCard;
  library: RegexLibrary;
  ready: boolean;
  extract(): void;
  save(ids: string[], copies: RegexResource[]): void;
  edit(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const original = getEmbeddedRegex(card);
  const extractable = original.filter(isRegexScript).length;
  const associated = orderedRegexResources(library, card.regexIds ?? []);
  const hasEditable = hasEditableEmbeddedRegex(card, library);
  const live = new Set(library.entries.map(({ id }) => id));
  const missing = card.embeddedRegexIds?.some((id) => id && !live.has(id));
  const { rows } = packageCharacterRegex(card, library);
  const status = hasEditable ? (missing ? "部分来源失效" : "已有编辑版") : original.length ? "仅保留原内嵌数据" : "";

  return (
    <section className="card space-y-2 p-3">
      <h2 className="text-sm font-semibold">角色卡正则</h2>
      <p className="text-xs text-muted">
        原内嵌 {original.length} 条 · 已关联 {associated.length} 条 · 默认导出 {rows.length} 条
        {status && " · " + status}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!ready} onClick={() => setOpen(true)}>管理正则关联</button>
        {extractable > 0 && (!hasEditable || missing) && <button className="btn" disabled={!ready}
          onClick={extract}>提取内嵌正则</button>}
      </div>
      {associated.length > 0 && (
        <ul className="max-h-36 space-y-1 overflow-y-auto" aria-label="关联正则">
          {associated.map(({ id, script }) => (
            <li key={id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{regexLabel(script.scriptName)}</span>
              <button className="btn" onClick={() => edit(id)}>编辑</button>
            </li>
          ))}
        </ul>
      )}
      {open && <AssociationDialog card={card} library={library} close={() => setOpen(false)}
        save={(ids, copies) => { save(ids, copies); setOpen(false); }} />}
    </section>
  );
}

function AssociationDialog({ card, library, close, save }: {
  card: CharacterCard;
  library: RegexLibrary;
  close(): void;
  save(ids: string[], copies: RegexResource[]): void;
}) {
  const [ids, setIds] = useState(card.regexIds ?? []);
  const [copies, setCopies] = useState<RegexResource[]>([]);
  const draft = { ...library, entries: [...library.entries, ...copies] };
  return (
    <WorldBookDialog title="管理角色卡正则" close={close} wide>
      <div className="space-y-3">
        <p className="text-xs text-muted">勾选共享资源，或创建独立副本。加入整组会按组内顺序关联各脚本，可在本卡内重新排序。</p>
        <RegexPicker library={draft} ids={ids} onChange={setIds} onCopy={(sources) => {
          const created = orderedRegexResources(draft, sources).map(copyRegexResource);
          setCopies([...copies, ...created]);
          setIds([...ids, ...created.map(({ id }) => id)]);
        }} />
        <RegexOrder ids={ids} library={draft} onChange={setIds} />
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={close}>取消</button>
          <button className="btn btn-primary" onClick={() =>
            save(ids, copies.filter(({ id }) => ids.includes(id)))}>保存关联</button>
        </div>
      </div>
    </WorldBookDialog>
  );
}
