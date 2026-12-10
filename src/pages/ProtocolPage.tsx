import { useState, type ReactNode } from "react";
import type { OutputField, OutputProtocol } from "../types/protocol";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";
import { newOutputField, newProtocol, protocolError } from "../features/protocol/protocolData";
import { useProtocols } from "../features/protocol/protocolContext";
import { protocolInstructions, protocolSample, protocolSampleKinds, type ProtocolSampleKind } from "../features/protocol/protocolFormat";
import { impacts, impactSummary, protocolContractChanged } from "../features/protocol/protocolRelations";
import { reorderItems } from "../features/regex/regexData";

const fieldTypes = { string: "文字", number: "数字", boolean: "是／否" };

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs">
    <span className="label">{label}</span>{children}
    {help && <span className="mt-1 block text-muted">{help}</span>}
  </label>;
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
      <details className="mr-auto min-w-0 text-xs text-muted">
        <summary className="cursor-pointer">字段编号</summary>
        <code className="break-all">{field.id}</code>
      </details>
      <button className="btn" type="button" aria-label="字段上移" disabled={first} onClick={() => move(-1)}>↑</button>
      <button className="btn" type="button" aria-label="字段下移" disabled={last} onClick={() => move(1)}>↓</button>
      <button className="btn text-danger" type="button" onClick={remove}>删除字段</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label="字段识别名" help="用英文字母、数字或下划线，例如 rank。填写后通常无需改动。"><input className="input" value={field.key} placeholder="rank" required
        onChange={(event) => update({ key: event.target.value })} /></Field>
      <Field label="模型输出时用的名字" help="模型写在标签或冒号前的名字，例如 rank 或「等级」。"><input className="input" value={field.outputName} required
        onChange={(event) => update({ outputName: event.target.value })} /></Field>
      <Field label="玩家显示名称" help="在编辑器中识别字段的中文名字，例如「等级」。美化里的文字由正则替换内容决定。"><input className="input" value={field.displayName} required
        onChange={(event) => update({ displayName: event.target.value })} /></Field>
      <Field label="兼容的旧字段名" help="旧卡使用过其他名字时填写，用顿号分开。没有旧写法可留空。"><input className="input" value={aliases} onChange={(event) => {
        setAliases(event.target.value); update({ aliases: strings(event.target.value) });
      }} /></Field>
      <Field label="允许填写哪类内容" help="默认是文字。计数或等级选数字，开关选是／否。"><select className="input" value={field.type} onChange={(event) => {
        update({ type: event.target.value as OutputField["type"], constraints: { ...field.constraints, min: undefined, max: undefined },
          initialValue: undefined });
        setInitial("");
      }}>
        <option value="string">文字</option><option value="number">数字</option><option value="boolean">是／否（true / false）</option>
      </select></Field>
      <Field label="示例值" help="生成测试原文时使用。留空会根据字段类型和限制生成示例。"><input className="input" value={field.example} onChange={(event) => update({ example: event.target.value })} /></Field>
    </div>
    <div className="flex flex-wrap gap-4 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={field.required}
        onChange={(event) => update({ required: event.target.checked })} />每次都要写这个字段</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={allowEmpty ?? false}
        onChange={(event) => update({ constraints: { ...field.constraints, allowEmpty: event.target.checked } })} />允许写出字段名但不填值</label>
    </div>
    <Field label="这个字段怎么写" help="例如「只写已知等级，未知时留空」。允许留空时记得勾选上方选项。"><textarea className="textarea" rows={2} value={field.description}
      onChange={(event) => update({ description: event.target.value })} /></Field>
    <details className="text-xs">
      <summary className="cursor-pointer">限制可填写的内容与预留信息</summary>
      <p className="mt-2 text-muted">有范围或固定选项时再填。留空时只核对字段类型和是否允许缺失、留空。</p>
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
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer">预留字段信息</summary>
        <p className="my-2 text-muted">这些值用于记下将来的使用约定。当前只保存记录，日常验证可留空。</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="值从哪里来"><select className="input" value={field.valueSource ?? ""}
            onChange={(event) => update({ valueSource: (event.target.value || undefined) as OutputField["valueSource"] })}>
            <option value="">未定义</option><option value="output">角色扮演回复</option><option value="manual">手动</option>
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
        <Field label="整段内容怎么写" help="新协议可用成对标签。已有文本是「等级：7」时，可选冒号分隔的格式。"><select className="input" value={draft.format} onChange={(event) =>
          change({ format: event.target.value as OutputProtocol["format"] })}>
          <option value="tags">成对标签（例如 &lt;rank&gt;7&lt;/rank&gt;）</option><option value="labels">冒号分隔（例如 等级：7）</option>
        </select></Field>
        <Field label="整段的外层标签" help="例如 status 会生成 &lt;status&gt; 和 &lt;/status&gt;，在字段段落外各占一行。"><input className="input" value={draft.blockTag} required
          onChange={(event) => change({ blockTag: event.target.value })} /></Field>
      </div>
      <Field label="何时输出这段内容" help="填写剧情里应触发的条件，例如「每轮最后输出状态栏」。可稍后带入世界书规则。"><textarea className="textarea" rows={3} value={draft.description}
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
    try { instructions = protocolInstructions(protocol); input = protocolSample(protocol, kind); }
    catch (reason) { sampleError = reason instanceof Error ? reason.message : String(reason); }
  }
  return <div className="h-full overflow-y-auto p-4">
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="card space-y-3 p-4" aria-label="输出协议怎么用">
        <h2 className="text-base font-semibold">约定模型要按什么格式回复</h2>
        <p className="text-sm text-muted">输出协议适合状态栏、面板等需要反复输出同一组信息的内容。例如约定每次写出时间、地点和等级。</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>新建协议，按输出顺序添加字段。</li>
          <li>在世界书条目选择这个协议，预览规则并按需追加到正文。</li>
          <li>生成识别正则，或给已有正则关联协议，再到工作台验证示例。</li>
        </ol>
      </section>
      <section className="card space-y-3 p-4" aria-label="编辑输出协议">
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
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">协议编号和修订记录</summary>
            <p className="break-all">第 {protocol.revision} 版 · {protocol.id}</p>
          </details>
          {protocol.description && <p className="whitespace-pre-wrap text-sm">{protocol.description}</p>}
          <ul className="divide-y divide-border">
            {protocol.fields.map(({ id, displayName, outputName, aliases, type, required }) =>
              <li key={id} className="flex flex-wrap items-center gap-x-3 py-2 text-sm">
                <span className="font-medium">{displayName}</span><code>{outputName}</code>
                <span className="text-xs text-muted">{fieldTypes[type]} · {required ? "必需" : "可选"}</span>
                {!!aliases.length && <span className="break-words text-xs text-muted">旧字段名 {aliases.join("、")}</span>}
              </li>)}
          </ul>
          <div className="space-y-1 border-t border-border pt-2 text-xs" aria-label="协议关联关系">
            <h3 className="font-medium">在哪里用了这份协议</h3>
            {related.length ? <ul className="space-y-1">{related.map((label) => <li key={label}>{label}</li>)}</ul>
              : <p className="text-muted">暂无关联资源。</p>}
          </div>
        </>}
      </section>
      {protocol && protocol.fields.length > 0 && <section className="card space-y-3 p-4" aria-label="协议规则及样本">
        <h2 className="text-base font-semibold">准备规则和测试原文</h2>
        <p className="text-xs text-muted">初次验证选「标准输出」。缺字段和错误格式用于检查正则会不会误认。兼容旧卡时可试「旧字段名」。</p>
        {instructions && <details>
          <summary className="cursor-pointer text-sm font-medium">世界书输出规则草稿</summary>
          <pre className="my-2 whitespace-pre-wrap break-words text-xs">{instructions}</pre>
        </details>}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="协议样本"><select className="input" value={kind} onChange={(event) => setKind(event.target.value as ProtocolSampleKind)}>
            {Object.entries(protocolSampleKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></Field>
          <button className="btn" disabled={input === undefined} onClick={() => { if (input !== undefined) onWorkbench(protocol.id, input, kind); }}>
            去工作台验证
          </button>
          <button className="btn" onClick={() => {
            onReview({ summary: "依据「" + protocol.name + "」创建标准识别正则并记录字段捕获映射。", operations: [
              { op: "generate_regex", protocolId: protocol.id, compatible: legacy },
            ] });
          }}>生成识别正则</button>
          <label className="flex items-center gap-2 self-center text-xs">
            <input type="checkbox" checked={legacy} onChange={(event) => setLegacy(event.target.checked)} />生成时识别已登记的旧字段名
          </label>
        </div>
        <p className="text-xs text-muted">生成识别正则会先打开确认页。已有美化正则时，也可在正则编辑页直接选择协议并指定字段来源。</p>
        {input !== undefined && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-panel-2 p-3 text-xs">{input}</pre>}
        {sampleError && <p className="text-xs text-danger" role="alert">{sampleError}</p>}
      </section>}
    </div>
    {draft && <ProtocolEditor initial={draft.data} original={draft.original} close={() => setDraft(undefined)}
      saved={(id) => { setActiveId(id); setKind("normal"); setDraft(undefined); }} />}
  </div>;
}
