import { useState, type ReactNode } from "react";
import type { OutputField, OutputProtocol } from "../types/protocol";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";
import { newOutputField, newProtocol, protocolError } from "../features/protocol/protocolData";
import { useProtocols } from "../features/protocol/protocolContext";
import { protocolInstructions, protocolSample, protocolSampleKinds, type ProtocolSampleKind } from "../features/protocol/protocolFormat";
import { impacts, impactSummary, protocolContractChanged } from "../features/protocol/protocolRelations";
import { reorderItems } from "../features/regex/regexData";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs"><span className="label">{label}</span>{children}</label>;
}

function OutputFieldEditor({ field, update, move, remove, first, last }: {
  field: OutputField;
  update(patch: Partial<OutputField>): void;
  move(delta: -1 | 1): void;
  remove(): void;
  first: boolean;
  last: boolean;
}) {
  const { allowEmpty, min, max, choices } = field.constraints;
  const [aliases, setAliases] = useState(field.aliases.join("、"));
  const [choicesText, setChoicesText] = useState(choices?.join("\n") ?? "");
  const [initial, setInitial] = useState(field.initialValue === undefined ? "" : String(field.initialValue));
  const strings = (value: string) => value.split(/[、,\r\n]+/).map((item) => item.trim()).filter(Boolean);
  return <fieldset className="space-y-2 rounded border border-border p-3">
    <legend className="px-1 text-xs font-medium">{field.displayName || "新字段"}</legend>
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto break-all font-mono text-xs text-muted">ID {field.id}</span>
      <button className="btn" type="button" aria-label="字段上移" disabled={first} onClick={() => move(-1)}>↑</button>
      <button className="btn" type="button" aria-label="字段下移" disabled={last} onClick={() => move(1)}>↓</button>
      <button className="btn text-danger" type="button" onClick={remove}>删除字段</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label="机器标识"><input className="input" value={field.key} placeholder="rank" required
        onChange={(event) => update({ key: event.target.value })} /></Field>
      <Field label="标准输出名称"><input className="input" value={field.outputName} required
        onChange={(event) => update({ outputName: event.target.value })} /></Field>
      <Field label="玩家显示名称"><input className="input" value={field.displayName} required
        onChange={(event) => update({ displayName: event.target.value })} /></Field>
      <Field label="旧字段别名（顿号分隔）"><input className="input" value={aliases} onChange={(event) => {
        setAliases(event.target.value); update({ aliases: strings(event.target.value) });
      }} /></Field>
      <Field label="数据类型"><select className="input" value={field.type} onChange={(event) => {
        update({ type: event.target.value as OutputField["type"], constraints: { ...field.constraints, min: undefined, max: undefined },
          initialValue: undefined });
        setInitial("");
      }}>
        <option value="string">字符串</option><option value="number">数字</option><option value="boolean">布尔值</option>
      </select></Field>
      <Field label="示例值"><input className="input" value={field.example} onChange={(event) => update({ example: event.target.value })} /></Field>
    </div>
    <div className="flex flex-wrap gap-4 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={field.required}
        onChange={(event) => update({ required: event.target.checked })} />必需字段</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={allowEmpty ?? false}
        onChange={(event) => update({ constraints: { ...field.constraints, allowEmpty: event.target.checked } })} />允许空值</label>
    </div>
    <Field label="字段说明及未知信息规则"><textarea className="textarea" rows={2} value={field.description}
      onChange={(event) => update({ description: event.target.value })} /></Field>
    <details className="text-xs">
      <summary className="cursor-pointer">约束与变量接口</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {field.type !== "boolean" && (["min", "max"] as const).map((bound) => <Field key={bound}
          label={(bound === "min" ? "最小" : "最大") + (field.type === "number" ? "值" : "长度")}>
          <input className="input" type="number" step={field.type === "number" ? "any" : "1"} value={(bound === "min" ? min : max) ?? ""}
            onChange={(event) => update({ constraints: { ...field.constraints,
              [bound]: event.target.value === "" ? undefined : Number(event.target.value) } })} />
        </Field>)}
        <Field label="允许值（每行一个）"><textarea className="textarea" rows={2} value={choicesText} onChange={(event) => {
          setChoicesText(event.target.value);
          update({ constraints: { ...field.constraints, choices: event.target.value.split(/\r?\n/).filter((part) => part !== "") } });
        }} /></Field>
        <Field label="字段值来源"><select className="input" value={field.valueSource ?? ""}
          onChange={(event) => update({ valueSource: (event.target.value || undefined) as OutputField["valueSource"] })}>
          <option value="">未定义</option><option value="output">RP 输出</option><option value="manual">手动</option>
        </select></Field>
        <Field label="字段更新规则"><select className="input" value={field.updateRule ?? ""}
          onChange={(event) => update({ updateRule: (event.target.value || undefined) as OutputField["updateRule"] })}>
          <option value="">未定义</option><option value="replace">替换值</option><option value="keep-on-empty">空值时保留</option>
        </select></Field>
        <Field label="初始值定义">
          {field.type === "boolean"
            ? <select className="input" value={initial} onChange={(event) => {
              const value = event.target.value;
              setInitial(value);
              update({ initialValue: value ? value === "true" : undefined });
            }}><option value="">未定义</option><option value="true">true</option><option value="false">false</option></select>
            : <input className="input" type={field.type === "number" ? "number" : "text"} step="any" value={initial}
              onChange={(event) => {
                const value = event.target.value;
                setInitial(value);
                update({ initialValue: value === "" ? undefined : field.type === "number" ? Number(value) : value });
              }} />}
        </Field>
      </div>
    </details>
  </fieldset>;
}

function ProtocolEditor({ initial, original, close, saved }: {
  initial: OutputProtocol; original?: OutputProtocol; close(): void; saved(id: string): void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const { saveProtocol, value } = useProtocols();
  const change = (patch: Partial<OutputProtocol>) => setDraft((current) => ({ ...current, ...patch }));
  const list = value ? impactSummary(impacts(value, [{ id: draft.id, kind: "protocol" }])) : [];
  return <WorldBookDialog title={original ? "编辑输出协议" : "新建输出协议"} close={close} wide>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const invalid = protocolError(draft);
      if (invalid) { setError(invalid); return; }
      const removed = original?.fields.some(({ id }) => !draft.fields.some((field) => field.id === id));
      if (original && (removed || list.length > 0 && protocolContractChanged(original, draft)) && !window.confirm(
        (removed ? "保存并删除字段？" : "保存会改变输出约定。继续？") + "\n" +
        (list.length ? "受影响的资源\n" + list.join("\n") : "此协议暂无关联资源。"))) return;
      const message = saveProtocol(draft, original);
      if (message) { setError(message); return; }
      saved(draft.id);
    }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="协议名称"><input className="input" value={draft.name} required onChange={(event) => change({ name: event.target.value })} /></Field>
        <Field label="输出格式"><select className="input" value={draft.format} onChange={(event) =>
          change({ format: event.target.value as OutputProtocol["format"] })}>
          <option value="tags">结构化标签（推荐）</option><option value="labels">带标签的文本</option>
        </select></Field>
        <Field label="外层标签"><input className="input" value={draft.blockTag} required
          onChange={(event) => change({ blockTag: event.target.value })} /></Field>
      </div>
      <Field label="协议说明与触发条件"><textarea className="textarea" rows={3} value={draft.description}
        onChange={(event) => change({ description: event.target.value })} /></Field>
      {draft.fields.map((field, index) => <OutputFieldEditor key={field.id} field={field} first={index === 0} last={index === draft.fields.length - 1}
        update={(patch) => setDraft((current) => ({ ...current,
          fields: current.fields.map((item) => item.id === field.id ? { ...item, ...patch } : item) }))}
        move={(delta) => change({ fields: reorderItems(draft.fields, index, delta) })}
        remove={() => change({ fields: draft.fields.filter(({ id }) => id !== field.id) })} />)}
      <div className="flex flex-wrap gap-2">
        <button className="btn" type="button" onClick={() => change({ fields: [...draft.fields, newOutputField()] })}>添加字段</button>
        <button className="btn btn-primary" type="submit">保存协议</button>
        <button className="btn" type="button" onClick={close}>取消编辑</button>
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </form>
  </WorldBookDialog>;
}

export default function ProtocolPage({ onWorkbench, onReview }: {
  onWorkbench(protocolId: string, input: string, kind: ProtocolSampleKind): void;
  onReview(response: Record<string, unknown>): void;
}) {
  const { value, protocols } = useProtocols();
  const [activeId, setActiveId] = useState("");
  const [draft, setDraft] = useState<{ data: OutputProtocol; original?: OutputProtocol }>();
  const [kind, setKind] = useState<ProtocolSampleKind>("normal");
  const [legacy, setLegacy] = useState(true);
  const protocol = protocols.find(({ id }) => id === activeId) ?? protocols[0];
  const related = value && protocol ? impactSummary(impacts(value, [{ id: protocol.id, kind: "protocol" }])) : [];
  let input: string | undefined;
  let instructions: string | undefined;
  let sampleError: string | undefined;
  if (protocol && protocol.fields.length) {
    try { input = protocolSample(protocol, kind); instructions = protocolInstructions(protocol); }
    catch (reason) { sampleError = reason instanceof Error ? reason.message : String(reason); }
  }
  return <div className="h-full overflow-y-auto p-4">
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field label="输出协议"><select className="input" value={protocol?.id ?? ""} onChange={(event) => {
              setActiveId(event.target.value); setKind("normal");
            }}>
              {!protocol && <option value="">暂无输出协议</option>}
              {protocols.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></Field>
          </div>
          <button className="btn btn-primary" disabled={!value} onClick={() => setDraft({ data: newProtocol() })}>新建输出协议</button>
          {protocol && <>
            <button className="btn" onClick={() => setDraft({ data: protocol, original: protocol })}>编辑协议</button>
            <button className="btn text-danger" onClick={() =>
              onReview({ summary: "删除输出协议「" + protocol.name + "」。相关资源的引用将显示为失效。", operations: [
                { op: "delete_protocol", id: protocol.id },
              ] })}>删除协议</button>
          </>}
        </div>
        {protocol && <>
          <p className="break-all text-xs text-muted">修订 {protocol.revision} · ID {protocol.id}</p>
          {protocol.description && <p className="whitespace-pre-wrap text-sm">{protocol.description}</p>}
          <ul className="divide-y divide-border">
            {protocol.fields.map(({ id, displayName, outputName, aliases, type, required }) =>
              <li key={id} className="flex flex-wrap items-center gap-x-3 py-2 text-sm">
                <span className="font-medium">{displayName}</span><code>{outputName}</code>
                <span className="text-xs text-muted">{type} · {required ? "必需" : "可选"}</span>
                {!!aliases.length && <span className="break-words text-xs text-muted">别名 {aliases.join("、")}</span>}
              </li>)}
          </ul>
          <div className="border-t border-border pt-2 text-xs" aria-label="协议关联关系">
            {related.length ? <ul className="space-y-1">{related.map((label) => <li key={label}>{label}</li>)}</ul>
              : <p className="text-muted">暂无关联资源。</p>}
          </div>
        </>}
      </section>
      {protocol && protocol.fields.length > 0 && <section className="card space-y-3 p-4" aria-label="协议规则及样本">
        {instructions && <details>
          <summary className="cursor-pointer text-sm font-medium">世界书输出规则草稿</summary>
          <pre className="my-2 whitespace-pre-wrap break-words text-xs">{instructions}</pre>
        </details>}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="协议样本"><select className="input" value={kind} onChange={(event) => setKind(event.target.value as ProtocolSampleKind)}>
            {Object.entries(protocolSampleKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></Field>
          <button className="btn" disabled={input === undefined} onClick={() => { if (input !== undefined) onWorkbench(protocol.id, input, kind); }}>
            载入正则工作台
          </button>
          <button className="btn" onClick={() => {
            onReview({ summary: "依据「" + protocol.name + "」创建标准识别正则并记录字段捕获映射。", operations: [
              { op: "generate_regex", protocolId: protocol.id, compatible: legacy },
            ] });
          }}>生成识别正则</button>
          <label className="flex items-center gap-2 self-center text-xs">
            <input type="checkbox" checked={legacy} onChange={(event) => setLegacy(event.target.checked)} />兼容字段别名
          </label>
        </div>
        {input !== undefined && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-panel-2 p-3 text-xs">{input}</pre>}
        {sampleError && <p className="text-xs text-danger" role="alert">{sampleError}</p>}
      </section>}
    </div>
    {draft && <ProtocolEditor initial={draft.data} original={draft.original} close={() => setDraft(undefined)}
      saved={(id) => { setActiveId(id); setKind("normal"); setDraft(undefined); }} />}
  </div>;
}
