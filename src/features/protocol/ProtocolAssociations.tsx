import { useState } from "react";
import type { CharacterCard, CharacterRpResources } from "../../types/character";
import type { OutputField, RegexProtocolBinding } from "../../types/protocol";
import type { RegexResource } from "../../types/regex";
import type { WorldBookEntry } from "../../types/worldbook";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { captureName } from "./protocolData";
import { useProtocols } from "./protocolContext";
import { protocolInstructions } from "./protocolFormat";

type Choice = { id: string; name: string };

function AssociationPicker({ label, ids, choices, change }: {
  label: string; ids: string[]; choices: Choice[]; change(ids: string[]): void;
}) {
  const names = new Map(choices.map(({ id, name }) => [id, name]));
  const remaining = choices.filter(({ id }) => !ids.includes(id));
  if (!choices.length && !ids.length) return <p className="text-xs text-muted">{label} · 暂无可关联资源</p>;
  return <div className="space-y-1">
    <label className="block text-xs"><span className="label">{label}</span>
      <select className="input max-w-xl" value="" disabled={!remaining.length} onChange={(event) => {
        if (event.target.value) change([...ids, event.target.value]);
      }}>
        <option value="">添加关联</option>
        {remaining.map(({ id, name }) => <option key={id} value={id}>{name || "未命名"}</option>)}
      </select>
    </label>
    {ids.length > 0 && <ul className="flex flex-wrap gap-2">
      {ids.map((id) => <li className="flex max-w-full items-center gap-1 rounded bg-panel-2 px-2 py-1 text-xs" key={id}>
        <span className="break-all">{names.get(id) || (names.has(id) ? "未命名" : "失效引用 · " + id)}</span>
        <button type="button" className="btn btn-ghost !px-1" aria-label={"移除关联 " + (names.get(id) || id)}
          onClick={() => change(ids.filter((item) => item !== id))}>×</button>
      </li>)}
    </ul>}
  </div>;
}

export function ProtocolPicker({ label = "关联输出协议", ids, change }: {
  label?: string; ids?: string[]; change(ids: string[]): void;
}) {
  const { protocols } = useProtocols();
  return <AssociationPicker label={label} ids={ids ?? []} choices={protocols} change={change} />;
}

export function EntryProtocols({ entry, update }: { entry: WorldBookEntry; update(patch: Partial<WorldBookEntry>): void }) {
  const { protocols } = useProtocols();
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState("");
  const selected = protocols.filter(({ id }) => entry.outputProtocolIds?.includes(id));
  return <div className="space-y-2 rounded border border-border p-2">
    <ProtocolPicker label="条目关联输出协议" ids={entry.outputProtocolIds} change={(outputProtocolIds) => update({ outputProtocolIds })} />
    {!!selected.length && <button className="btn" type="button" onClick={() => {
      setError("");
      try { setPreview(selected.map((protocol) => protocolInstructions(protocol)).join("\n\n")); }
      catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    }}>预览协议输出规则</button>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {preview !== undefined && <WorldBookDialog title="输出规则草稿" close={() => setPreview(undefined)} wide>
      <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded bg-panel-2 p-3 text-xs">{preview}</pre>
      <div className="mt-3 flex gap-2">
        <button className="btn btn-primary" onClick={() => {
          update({ content: [entry.content, preview].filter(Boolean).join("\n\n") });
          setPreview(undefined);
        }}>追加到条目正文</button>
        <button className="btn" onClick={() => setPreview(undefined)}>取消</button>
      </div>
    </WorldBookDialog>}
  </div>;
}

function CaptureInput({ field, group, change }: { field: OutputField; group?: string | number; change(value?: string | number): void }) {
  const [error, setError] = useState("");
  return <label className="block text-xs">
    <span className="label">{field.displayName} · {field.outputName}</span>
    <input className="input" key={String(group)} defaultValue={group ?? ""} placeholder="捕获组编号或名称" aria-invalid={!!error}
      onBlur={(event) => {
        const value = event.target.value.trim();
        if (value === "") { change(undefined); setError(""); return; }
        if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) { change(Number(value)); setError(""); return; }
        if (captureName.test(value)) { change(value); setError(""); return; }
        setError("需要正整数或英文字母开头的捕获组名称。");
      }} />
    {error && <span className="text-danger" role="alert">{error}</span>}
  </label>;
}

export function ScriptProtocols({ resource, change }: { resource: RegexResource; change(value: RegexProtocolBinding[]): void }) {
  const { protocols } = useProtocols();
  const bindings = resource.protocolBindings ?? [];
  return <section className="mx-auto mb-3 max-w-5xl space-y-2 rounded border border-border p-3" aria-label="正则协议和捕获映射">
    <ProtocolPicker label="正则关联输出协议" ids={bindings.map(({ protocolId }) => protocolId)} change={(ids) =>
      change(ids.map((id) => bindings.find(({ protocolId }) => protocolId === id) ?? { protocolId: id, captures: [] }))} />
    {bindings.map((binding) => {
      const protocol = protocols.find(({ id }) => id === binding.protocolId);
      if (!protocol) return null;
      const invalid = binding.captures.filter(({ fieldId }) => !protocol.fields.some(({ id }) => id === fieldId));
      const update = (captures: RegexProtocolBinding["captures"]) => change(bindings.map((item) =>
        item === binding ? { ...binding, captures } : item));
      return <details key={binding.protocolId} className="text-xs">
        <summary className="cursor-pointer">{protocol.name} · 捕获组映射 {binding.captures.length} 项</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {protocol.fields.map((field) => <CaptureInput key={field.id} field={field}
            group={binding.captures.find(({ fieldId }) => fieldId === field.id)?.group} change={(group) => {
              const previous = binding.captures.find((item) => item.fieldId === field.id);
              if (previous?.group === group) return;
              const retained = binding.captures.filter(({ fieldId }) => fieldId !== field.id);
              update(group === undefined ? retained : [...retained, { fieldId: field.id, group }]);
            }} />)}
        </div>
        {invalid.length > 0 && <button className="btn mt-2" onClick={() =>
          update(binding.captures.filter((item) => !invalid.includes(item)))}>移除 {invalid.length} 条失效字段映射</button>}
      </details>;
    })}
  </section>;
}

export function CardRpAssociations({ card, update }: { card: CharacterCard; update(value: CharacterRpResources): void }) {
  const { value } = useProtocols();
  if (!value) return null;
  const rp = card.rpResources ?? { protocolIds: [], worldBookIds: [], regex: [] };
  return <section className="card space-y-3 p-3" aria-label="RP 设计关联">
    <h2 className="text-sm font-semibold">RP 设计关联</h2>
    <p className="text-xs text-muted">此处记录创作配套资源。执行顺序和导出内容在「角色卡正则」及「导出角色卡」中配置。</p>
    <ProtocolPicker label="RP 输出协议" ids={rp.protocolIds} change={(protocolIds) => update({ ...rp, protocolIds })} />
    <AssociationPicker label="配套世界书" ids={rp.worldBookIds} choices={value.books}
      change={(worldBookIds) => update({ ...rp, worldBookIds })} />
    <AssociationPicker label="配套正则组和独立正则" ids={rp.regex.map(({ kind, id }) => kind + ":" + id)}
      choices={[
        ...value.library.groups.map(({ id, name }) => ({ id: "group:" + id, name: "组 · " + name })),
        ...value.library.entries.map(({ id, script }) => ({ id: "script:" + id, name: "正则 · " + script.scriptName })),
      ]} change={(ids) => update({ ...rp, regex: ids.map((key) =>
        key.startsWith("group:") ? { kind: "group", id: key.slice(6) } : { kind: "script", id: key.slice(7) }) })} />
  </section>;
}
