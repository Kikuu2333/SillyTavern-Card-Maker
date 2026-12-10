import { ResourceTree } from "../../components/ResourceTree";
import type { ResourceNode } from "../../components/resourceTreeData";
import { authoringResourceNodes } from "../chat/authoringResourceTree";
import { useState } from "react";
import type { CharacterCard, CharacterRpResources } from "../../types/character";
import type { OutputField, RegexProtocolBinding } from "../../types/protocol";
import type { RegexResource } from "../../types/regex";
import type { WorldBookEntry } from "../../types/worldbook";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { ResourceRelationshipHelp } from "./ResourceRelationshipHelp";
import { captureName } from "./protocolData";
import { useProtocols } from "./protocolContext";
import { protocolInstructions } from "./protocolFormat";

type Choice = { id: string; name: string };

function AssociationPicker({ label, ids, choices, help, change, nodes }: {
  label: string; ids: string[]; choices: Choice[]; nodes?: ResourceNode[]; help?: string; change(ids: string[]): void;
}) {
  const names = new Map(choices.map(({ id, name }) => [id, name]));
  return <details className="space-y-1 rounded border border-border p-2">
    <summary className="cursor-pointer text-xs font-medium">{label}（{ids.length}）</summary>
    <ResourceTree label={"搜索" + label} storageKey={"protocol-association:" + label}
      nodes={nodes ?? choices.map(({ id, name }) => ({ id, key: id, label: name || "未命名" }))}
      channels={[{ label: "关联", selected: new Set(ids), batch: true,
        change: (keys, on) => change(on ? [...new Set([...ids, ...keys])] : ids.filter((id) => !keys.includes(id))),
      }]} />
    {help && <p className="text-xs text-muted">{help}</p>}
    {ids.length > 0 && <ul className="flex flex-wrap gap-2">
      {ids.map((id) => <li className="flex max-w-full items-center gap-1 rounded bg-panel-2 px-2 py-1 text-xs" key={id}>
        <span className="break-all">{names.get(id) || (names.has(id) ? "未命名" : "失效引用 · " + id)}</span>
        <button type="button" className="btn btn-ghost !px-1" aria-label={"移除关联 " + (names.get(id) || id)}
          onClick={() => change(ids.filter((item) => item !== id))}>×</button>
      </li>)}
    </ul>}
  </details>;
}

export function ProtocolPicker({ label = "关联输出协议", ids, help, change }: {
  label?: string; ids?: string[]; help?: string; change(ids: string[]): void;
}) {
  const { protocols } = useProtocols();
  return <AssociationPicker label={label} ids={ids ?? []} choices={protocols}
    help={help ?? "有固定格式要检查时选择一份协议。暂无选项时可以先到「输出协议」页新建。"} change={change} />;
}

export function EntryProtocols({ entry, update }: { entry: WorldBookEntry; update(patch: Partial<WorldBookEntry>): void }) {
  const { protocols } = useProtocols();
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState("");
  const selected = protocols.filter(({ id }) => entry.outputProtocolIds?.includes(id));
  return <div className="space-y-2 rounded border border-border p-2">
    <ProtocolPicker label="条目使用的输出协议" ids={entry.outputProtocolIds}
      help="有状态栏等固定格式时选协议。要让世界书实际告诉模型怎么写，还要预览规则并追加到正文。"
      change={(outputProtocolIds) => update({ outputProtocolIds })} />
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
    <input className="input" key={String(group)} defaultValue={group ?? ""} placeholder="例如 1 或 rank" aria-invalid={!!error}
      onBlur={(event) => {
        const value = event.target.value.trim();
        if (value === "") { change(undefined); setError(""); return; }
        if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) { change(Number(value)); setError(""); return; }
        if (captureName.test(value)) { change(value); setError(""); return; }
        setError("请输入从 1 开始的组编号，或正则中已经命名的组。");
      }} />
    {error && <span className="text-danger" role="alert">{error}</span>}
  </label>;
}

export function ScriptProtocols({ resource, change }: { resource: RegexResource; change(value: RegexProtocolBinding[]): void }) {
  const { protocols } = useProtocols();
  const bindings = resource.protocolBindings ?? [];
  return <details className="mx-auto mb-3 max-w-5xl space-y-2 rounded border border-border p-3" open={bindings.length > 0}>
    <summary className="cursor-pointer text-sm font-medium">输出协议关联（选填）{bindings.length > 0 && " · " + bindings.length + " 份"}</summary>
    <ProtocolPicker label="这条正则识别哪份协议"
      help="只有要核对正则能否读出协议里的字段时才需要选。一般的替换和美化可以留空。" ids={bindings.map(({ protocolId }) => protocolId)} change={(ids) =>
      change(ids.map((id) => bindings.find(({ protocolId }) => protocolId === id) ?? { protocolId: id, captures: [] }))} />
    {bindings.map((binding) => {
      const protocol = protocols.find(({ id }) => id === binding.protocolId);
      if (!protocol) return null;
      const invalid = binding.captures.filter(({ fieldId }) => !protocol.fields.some(({ id }) => id === fieldId));
      const update = (captures: RegexProtocolBinding["captures"]) => change(bindings.map((item) =>
        item === binding ? { ...binding, captures } : item));
      return <details key={binding.protocolId} className="text-xs">
        <summary className="cursor-pointer">{protocol.name} · 从哪里读出各字段（已填 {binding.captures.length} 项）</summary>
        <p className="mt-2 text-muted">填写正则括号的编号或名称。例如第一个括号抓到等级，就给「等级」填 1。由协议生成的正则会自动填好。</p>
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
  </details>;
}

export function CardRpAssociations({ card, update }: { card: CharacterCard; update(value: CharacterRpResources): void }) {
  const { value } = useProtocols();
  if (!value) return null;
  const rp = card.rpResources ?? { protocolIds: [], worldBookIds: [], regex: [] };
  const regexChoices = [
    ...value.library.groups.map(({ id, name }) => ({ kind: "group" as const, id, name: "组 · " + name })),
    ...value.library.entries.map(({ id, script }) => ({ kind: "script" as const, id, name: "正则 · " + script.scriptName })),
  ];
  return <section className="card space-y-3 p-3" aria-label="RP 设计关联">
    <h2 className="text-sm font-semibold">角色扮演配套资源</h2>
    <p className="text-xs text-muted">需要把同一套角色玩法的资源记在一起时，在下方加入。要把资源真正写入卡文件，请在「导出角色卡」里选择。</p>
    <ResourceRelationshipHelp />
    <ProtocolPicker label="这个角色使用的输出协议" help="例如该角色的状态栏格式。角色没有固定回复格式时可留空。" ids={rp.protocolIds} change={(protocolIds) => update({ ...rp, protocolIds })} />
    <AssociationPicker label="配套世界书" ids={rp.worldBookIds} choices={value.books}
      change={(worldBookIds) => update({ ...rp, worldBookIds })} />
    <AssociationPicker label="配套正则组和独立正则" ids={rp.regex.map(({ kind, id }) => kind + ":" + id)}
      choices={regexChoices.map(({ kind, id, name }) => ({ id: kind + ":" + id, name }))}
      nodes={authoringResourceNodes(regexChoices.map(({ kind, id, name }) =>
        ({ kind, key: JSON.stringify([kind, id]), label: name })), value.library).map((node) => ({
          ...node, key: node.key ? (JSON.parse(node.key) as string[]).join(":") : undefined,
        }))} change={(ids) => update({ ...rp, regex: ids.map((key) =>
        key.startsWith("group:") ? { kind: "group", id: key.slice(6) } : { kind: "script", id: key.slice(7) }) })} />
  </section>;
}
