import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useProtocols } from "../protocol/protocolContext";
import { protocolSample, protocolSampleKinds, type ProtocolSampleKind } from "../protocol/protocolFormat";
import { diagnoseProtocolRun, type ProtocolRunReport } from "../protocol/protocolTest";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexSample, RegexTestOptions, RegexTestTarget, RegexTextTemplate, RegexWorkbenchPurpose, RegexWorkbenchState } from "../../types/regex";
import type { OutputProtocol } from "../../types/protocol";
import { regexFields } from "./regexAiOperations";
import { testStages as stages, stageHelp, placementHelp, depthHelp, timeoutHelp, editHelp, macroHelp } from "./regexTestText";
import { reorderItems } from "./regexData";
import { RegexTemplates } from "./RegexTemplates";
import { RegexTextEditor } from "./RegexTextEditor";
import { runRegexTest } from "./runRegexTest";
import type { useRegexWorkbench } from "./useRegexWorkbench";
import { newScenario, parseTestMacros } from "./workbenchData";
import { resolveWorkbenchTargets, runWorkbench, type WorkbenchRun, type WorkbenchScript, type WorkbenchStep } from "./workbenchEngine";

const PlayerPreview = lazy(() => import("./RegexPlayerPreview").then((module) => ({ default: module.RegexPlayerPreview })));
const views = { source: "替换后的文字", player: "玩家看到的效果", ai: "发给模型的文字" } as const;
const purposes = {
  test: { name: "普通正则测试", help: "选一条正则，填入原文并运行。结果会显示改成了什么，展开运行详情可以看匹配到了哪些文字。" },
  preview: { name: "美化预览", help: "选择美化正则，粘贴一段聊天原文后运行，再切换手机或桌面宽度。只要看效果，可以直接使用此处的玩家预览。" },
  protocol: { name: "输出协议验证", help: "选择协议与对应的正则，用标准示例起步，再试缺字段、格式错误或旧字段名。运行后查看原文格式和正则提取的字段是否符合约定。" },
} satisfies Record<RegexWorkbenchPurpose, { name: string; help: string }>;
const runModes = {
  single: { name: "测一条正则", help: "只跑下方选中的一条正则。初次检查查找和替换时选这里。" },
  sequence: { name: "多条依次运行", help: "后一条接着处理前一条的结果。可加入单条正则、正则组或角色卡的默认导出正则。" },
  compare: { name: "对比多个方案", help: "每个方案都从同一份原文开始。适合比较不同规则组合或美化样式。" },
} as const;
type ResolvedScenario = { name: string; scripts: WorkbenchScript[] };
interface RunReport {
  items: { name: string; value: WorkbenchRun; protocolReport?: ProtocolRunReport }[];
  expected: string | null;
  state: RegexWorkbenchState;
  protocol?: OutputProtocol;
  timeout: string;
  sample?: RegexSample;
  scenarios: ResolvedScenario[];
  bindings: string;
}

// 比较本次实际使用的脚本。角色卡内嵌脚本在解析时会重新生成对象。
function sameScenarios(previous: ResolvedScenario[], current: ResolvedScenario[]) {
  return previous.length === current.length && previous.every(({ name, scripts }, index) => {
    const next = current[index];
    return name === next.name && scripts.length === next.scripts.length && scripts.every((item, position) => {
      const other = next.scripts[position];
      const a = item.script, b = other.script;
      return item.key === other.key && item.name === other.name && item.source === other.source && item.error === other.error &&
        (a === b || Boolean(a && b && regexFields.every((field) => {
          const value = a[field], otherValue = b[field];
          return value === otherValue || Array.isArray(value) && Array.isArray(otherValue) &&
            value.length === otherValue.length && value.every((part, i) => part === otherValue[i]);
        })));
    });
  });
}
export type WorkbenchReference = { name: string; input: string; options: RegexTestOptions; step?: WorkbenchStep; output?: string; expected?: string; protocolReport?: ProtocolRunReport };

function TargetEditor({ items, choices, change }: {
  items: RegexTestTarget[];
  choices: { target: RegexTestTarget; label: string }[];
  change(items: RegexTestTarget[]): void;
}) {
  const keyOf = ({ kind, id }: RegexTestTarget) => kind + ":" + id;
  const byKey = new Map(choices.map(({ target, label }) => [keyOf(target), { target, label }]));
  const chosen = new Set(items.map(keyOf));
  return <div className="space-y-1">
    <select className="input" aria-label="添加测试正则、组或角色卡" value="" onChange={(event) => {
      const item = byKey.get(event.target.value);
      if (item) change([...items, item.target]);
    }}>
      <option value="">添加正则、正则组或角色卡</option>
      {choices.map(({ target, label }) => <option key={keyOf(target)} value={keyOf(target)} disabled={chosen.has(keyOf(target))}>{label}</option>)}
    </select>
    <ol className="space-y-1">
      {items.map((item, index) => <li key={keyOf(item) + index} className="flex items-center gap-1 rounded bg-panel-2 p-1 text-xs">
        <span className="mr-auto break-all">{index + 1}. {byKey.get(keyOf(item))?.label ?? "失效引用 · " + item.id}</span>
        <button className="btn" aria-label="测试顺序上移" disabled={index === 0} onClick={() => change(reorderItems(items, index, -1))}>↑</button>
        <button className="btn" aria-label="测试顺序下移" disabled={index === items.length - 1} onClick={() => change(reorderItems(items, index, 1))}>↓</button>
        <button className="btn" aria-label="移除测试项" onClick={() => change(items.filter((_, itemIndex) => itemIndex !== index))}>移除</button>
      </li>)}
    </ol>
  </div>;
}

function StepDetails({ step, refer }: { step: WorkbenchStep; refer?(): void }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const { result } = step;
  const count = result?.matches.length ?? 0;
  return <details className="rounded border border-border p-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer break-all">
      {step.name} · {step.source} · {step.error ?? result?.skipped ?? "已运行，匹配 " + count + " 次"}
    </summary>
    {open && <div className="mt-2 space-y-2">
      {refer && <button className="btn" onClick={refer}>发送本步到 AI 参考</button>}
      <RegexTextEditor label="这条正则收到的文字" value={step.input} rows={3} />
      {result && <>
        {result.unresolvedMacros.length > 0 && <p className="text-muted">缺少测试值的占位符 {result.unresolvedMacros.join("、")}</p>}
        {count > 0 && <ol className="max-h-48 space-y-1 overflow-auto font-mono">
          {result.matches.slice(page * 25, page * 25 + 25).map(({ start, end, text, captures, named }, index) =>
            <li className="break-all rounded bg-panel-2 p-1.5" key={index}>
              <span>匹配到 {JSON.stringify(text)}</span>
              {captures.length > 0 && <span> · 括号捕获 {JSON.stringify(captures)}</span>}
              {Object.keys(named).length > 0 && <span> · 按名称捕获 {JSON.stringify(named)}</span>}
              <span className="text-muted"> · 位置 {start}–{end}</span>
            </li>)}
        </ol>}
        {count > 25 && <div className="flex items-center gap-2">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          {page + 1} / {Math.ceil(count / 25)}
          <button className="btn" disabled={(page + 1) * 25 >= count} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
        <RegexTextEditor label="这条正则处理后的文字" value={result.output} rows={4} />
      </>}
    </div>}
  </details>;
}

export function RegexWorkbench({ work, library, cards, visible, active, refer, referProtocol }: {
  work: ReturnType<typeof useRegexWorkbench>;
  library: RegexLibrary;
  cards: CharacterCard[];
  visible: boolean;
  active: boolean;
  refer(value: WorkbenchReference): void;
  referProtocol(value: WorkbenchReference): void;
}) {
  const { state, templates, update, saveTemplates } = work;
  const { protocols } = useProtocols();
  const protocol = state.purpose === "protocol" ? protocols.find(({ id }) => id === state.protocolId) : undefined;
  const [sampleKind, setSampleKind] = useState<ProtocolSampleKind>("normal");
  function loadProtocolSample() {
    if (!protocol) return;
    try {
      const input = protocolSample(protocol, sampleKind);
      setSample(undefined);
      setError("");
      update({ input, templateId: "", protocolExpectation: sampleKind === "missing" || sampleKind === "malformed" ? "invalid" : "valid",
        ...(sampleKind === "alias" ? { protocolAliases: true } : {}) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  const [libraryOpen, setLibraryOpen] = useState<true | { input: string; options?: RegexTestOptions }>();
  const [timeout, setTimeoutText] = useState("1500");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<RunReport>();
  const [visibleResult, setVisibleResult] = useState(0);
  const [sample, setSample] = useState<{ scriptId: string; id: string; value: RegexSample }>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const script = library.entries.find(({ id }) => id === state.scriptId);
  const template = templates.find(({ id }) => id === state.templateId);
  const options = { ...state.options, stage: state.stage };
  const activeSample = sample?.scriptId === script?.id && sample?.value.input === state.input ? sample : undefined;
  const scenarios = useMemo(() => {
    const candidates = state.mode === "compare" ? state.scenarios : [{
      name: state.mode === "single" ? script?.script.scriptName || "单条正则" : "多条依次运行",
      targets: state.mode === "single" ? script ? [{ kind: "script" as const, id: script.id }] : [] : state.sequence,
    }];
    return candidates.map(({ name, targets }) => ({ name, scripts: resolveWorkbenchTargets(library, cards, targets) }));
  }, [state.mode, state.scenarios, state.sequence, script, library, cards]);
  const bindings = useMemo(() => protocol ? JSON.stringify(scenarios.map(({ scripts }) => scripts.map(({ resourceId }) =>
    library.entries.find(({ id }) => id === resourceId)?.protocolBindings?.find(({ protocolId }) => protocolId === protocol.id)))) : "",
    [scenarios, library.entries, protocol]);
  const scriptTarget = (id: string): RegexTestTarget => ({ kind: "script", id });
  const choices = [
    ...library.entries.map(({ id, script: item }) => ({ target: scriptTarget(id), label: "正则 · " + (item.scriptName || "未命名") })),
    ...library.groups.map(({ id, name }) => ({ target: { kind: "group" as const, id }, label: "正则组 · " + name })),
    ...cards.map(({ id, name }) => ({ target: { kind: "card" as const, id }, label: "角色卡 · " + (name || "未命名") })),
  ];
  const optionsPatch = (value: Partial<RegexTestOptions>) => update({ options: { ...options, ...value } });
  const getOptions = () => ({ ...options, macros: parseTestMacros(state.macroText) });
  const applyOptions = (value?: RegexTestOptions) => value
    ? { options: value, stage: value.stage, macroText: JSON.stringify(value.macros, null, 2) } : {};
  const load = (item: RegexTextTemplate) => {
    setSample(undefined);
    update({ input: item.input, templateId: item.id, ...applyOptions(item.options) });
  };
  const withOptions = (action: (opts: RegexTestOptions) => void) => {
    try { setError(""); action(getOptions()); } catch (reason) { setError(String(reason)); }
  };

  async function run() {
    if (pending.current) return;
    setError("");
    if (state.purpose === "protocol" && !protocol) {
      setError("请先选择要验证的输出协议。");
      return;
    }
    if (!scenarios.length || scenarios.some(({ scripts }) => !scripts.length)) {
      setError("请为每个方案选择至少一条可测试的正则。");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    try {
      const config = getOptions();
      const limit = Number(timeout);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_147_483_647) throw new Error("请输入有效的超时毫秒数。");
      const items = [];
      for (let index = 0; index < scenarios.length; index += 2) {
        items.push(...await Promise.all(scenarios.slice(index, index + 2).map(async ({ name, scripts }) => {
          const value = await runWorkbench(scripts, state.input, config, runRegexTest, limit, controller.signal);
          return { name, value, protocolReport: protocol ? diagnoseProtocolRun(protocol, value, library,
            state.protocolAliases === true, state.protocolExpectation ?? "valid") : undefined };
        })));
      }
      controller.signal.throwIfAborted();
      const sampleValue = activeSample?.value;
      const expected = state.mode === "single" && sampleValue &&
        sampleValue.options.stage === config.stage && sampleValue.options.placement === config.placement &&
        sampleValue.options.depth === config.depth && sampleValue.options.isEdit === config.isEdit &&
        JSON.stringify(sampleValue.options.macros) === JSON.stringify(config.macros) ? sampleValue.expected : null;
      setVisibleResult(0);
      setReport({ items, expected, state, protocol, timeout, sample: activeSample?.value, scenarios, bindings });
    } catch (reason) {
      setError(controller.signal.aborted ? "已取消本次测试。" : reason instanceof Error ? reason.message : String(reason));
      controller.abort();
    } finally {
      pending.current = null;
      setRunning(false);
    }
  }

  const stale = report && (report.protocol !== protocol || report.timeout !== timeout || report.sample !== activeSample?.value ||
    report.bindings !== bindings || (report.scenarios !== scenarios && !sameScenarios(report.scenarios, scenarios)) ||
    (["input", "stage", "mode", "purpose", "options", "macroText"] as const).some((key) => report.state[key] !== state[key]) ||
    (state.purpose === "protocol" && (["protocolId", "protocolAliases", "protocolExpectation"] as const)
      .some((key) => report.state[key] !== state[key])));
  const reportName = (name: string) => stale ? "上次运行 · " + name : name;

  return <div className={visible ? "min-h-0 flex-1 overflow-auto p-4" : "hidden"}>
    <div className="mx-auto max-w-[1400px] space-y-4">
      <section className="card space-y-3 p-4" aria-label="统一正则测试工作台">
        <div className="space-y-2">
          <h2 className="text-base font-semibold">你想测试什么？</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="测试用途">
            {Object.entries(purposes).map(([key, { name }]) => {
              const purpose = key as RegexWorkbenchPurpose;
              return <button key={purpose} className={"btn " + (state.purpose === purpose ? "btn-primary" : "")}
                aria-pressed={state.purpose === purpose} onClick={() => {
                  if (state.purpose !== purpose) update({ purpose, preview: purpose === "preview" ? "player" : "source" });
                }}>{name}</button>;
            })}
          </div>
          <p className="text-sm text-muted">{purposes[state.purpose].help}</p>
        </div>
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="正则运行方式">
            {Object.entries(runModes).map(([key, { name }]) => {
              const mode = key as RegexWorkbenchState["mode"];
              return <button className={"btn " + (state.mode === mode ? "btn-primary" : "")}
                aria-pressed={state.mode === mode} key={mode} onClick={() => update({ mode })}>{name}</button>;
            })}
            <button className="btn ml-auto" onClick={() => setLibraryOpen(true)}>公共原文模板库</button>
          </div>
          <p className="text-xs text-muted">{runModes[state.mode].help}</p>
        </div>
        {state.purpose === "protocol" && <section className="space-y-2 rounded border border-border p-3" aria-label="选择协议和示例">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">要核对的输出协议<select className="input" value={state.protocolId ?? ""}
              onChange={(event) => update({ protocolId: event.target.value || undefined, protocolExpectation: "valid" })}>
              <option value="">选择输出协议</option>
              {state.protocolId && !protocol && <option value={state.protocolId}>失效协议 · {state.protocolId}</option>}
              {protocols.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            {protocol && <>
              <label className="text-xs">示例原文<select className="input" value={sampleKind}
                onChange={(event) => setSampleKind(event.target.value as ProtocolSampleKind)}>
                {Object.entries(protocolSampleKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></label>
              <button className="btn" onClick={loadProtocolSample}>填入示例原文</button>
              <label className="text-xs">这段原文应该怎样？<select className="input" value={state.protocolExpectation ?? "valid"}
                onChange={(event) => update({ protocolExpectation: event.target.value === "invalid" ? "invalid" : "valid" })}>
                <option value="valid">格式正确，应该识别</option><option value="invalid">格式有误，应该拒绝</option>
              </select></label>
              <label className="flex items-center gap-1 self-center text-xs"><input type="checkbox" checked={state.protocolAliases ?? false}
                onChange={(event) => update({ protocolAliases: event.target.checked })} />允许已登记的旧字段名</label>
            </>}
          </div>
          <p className="text-xs text-muted">{!protocols.length ? "请先在「输出协议」页新建一个协议，再回来测试。"
            : "填入示例会替换下方测试原文，并自动选好应识别或应拒绝。用旧卡文本时，再允许已登记的旧字段名。"}</p>
          {protocol && <p className="text-xs text-muted">本次核对「{stages[state.stage]}」的结果，可在高级设置改动。手写正则需先指定各字段从哪组匹配文字提取。</p>}
        </section>}
        {state.mode === "single" && <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">测试正则<select className="input" aria-label="测试正则" value={script?.id ?? ""} onChange={(event) => update({ scriptId: event.target.value })}>
            <option value="">选择一条正则</option>
            {library.entries.map(({ id, script: item }) => <option key={id} value={id}>{item.scriptName || "未命名"} · {id.slice(0, 8)}</option>)}
          </select></label>
          {script && script.samples.length > 0 && <label className="text-xs">这条正则的已存样本<select className="input" value={activeSample?.id ?? ""} onChange={(event) => {
            const item = script.samples.find(({ id }) => id === event.target.value);
            setSample(item ? { scriptId: script.id, id: item.id, value: item } : undefined);
            if (item) update({ input: item.input, templateId: "", ...applyOptions(item.options) });
          }}>
            <option value="">当前原文</option>
            {script.samples.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
        </div>}
        {state.mode === "sequence" && <TargetEditor items={state.sequence} choices={choices} change={(sequence) => update({ sequence })} />}
        {state.mode === "compare" && <div className="space-y-2">
          {state.scenarios.map((scenario, index) => <div className="space-y-2 rounded border border-border p-2" key={scenario.id}>
            <div className="flex items-center gap-2">
              <input className="input" aria-label={"方案 " + (index + 1) + " 名称"} value={scenario.name}
                onChange={(event) => update({ scenarios: state.scenarios.map((item) => item.id === scenario.id ? { ...item, name: event.target.value } : item) }, false)} />
              <button className="btn" onClick={() => update({ scenarios: state.scenarios.filter(({ id }) => id !== scenario.id) })}>移除方案</button>
            </div>
            <TargetEditor items={scenario.targets} choices={choices}
              change={(targets) => update({ scenarios: state.scenarios.map((item) => item.id === scenario.id ? { ...item, targets } : item) })} />
          </div>)}
          <button className="btn" onClick={() => update({ scenarios: [...state.scenarios, newScenario("方案 " + (state.scenarios.length + 1))] })}>添加方案</button>
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          <select className="input max-w-sm" aria-label="从模板填入测试原文" value={template?.id ?? ""} onChange={(event) => {
            const item = templates.find(({ id }) => id === event.target.value);
            if (item) load(item);
            else update({ templateId: "" });
          }}>
            <option value="">选择公共原文模板</option>
            {templates.map(({ id, name, category }) => <option key={id} value={id}>{category ? category + " · " : ""}{name}</option>)}
          </select>
          <button className="btn" onClick={() => withOptions((config) => setLibraryOpen({ input: state.input, options: config }))}>另存为模板</button>
          {template && <>
            <button className="btn" onClick={() => load(template)}>恢复模板原文</button>
            <button className="btn" onClick={() => withOptions((config) => {
              if (!window.confirm("用当前测试原文和模拟参数覆盖「" + template.name + "」？")) return;
              saveTemplates(templates.map((item) => item.id === template.id
                ? { ...item, input: state.input, options: config, updatedAt: Date.now() } : item));
            })}>覆盖模板</button>
          </>}
        </div>
        <RegexTextEditor label="测试原文" value={state.input} rows={5} onChange={(input) => update({ input }, false)} />
        <details className="space-y-3 rounded border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">高级设置 <span className="text-xs font-normal text-muted">
            · {stages[state.stage]} · {REGEX_PLACEMENTS.find(({ value }) => value === options.placement)?.name ?? "其他消息来源"}
            {options.depth !== null && " · 位置 " + options.depth}{options.isEdit && " · 模拟消息编辑"}
            {state.macroText.trim() !== "{}" && " · 已自定义占位符"}{timeout !== "1500" && " · " + timeout + " 毫秒"}
          </span></summary>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">要检查哪种输出<select className="input" value={state.stage}
              onChange={(event) => update({ stage: event.target.value as RegexTestOptions["stage"] })}>
              {Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select><span className="text-muted">{stageHelp}</span></label>
            <label className="text-xs">把原文当成哪类消息<select className="input" value={options.placement}
              onChange={(event) => optionsPatch({ placement: Number(event.target.value) })}>
              {REGEX_PLACEMENTS.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
              {!REGEX_PLACEMENTS.some(({ value }) => value === options.placement) &&
                <option value={options.placement}>其他位置 {options.placement}</option>}
            </select><span className="text-muted">{placementHelp}</span></label>
            <label className="text-xs">消息在聊天中的位置（深度）<input className="input" type="number" step="1" value={options.depth ?? ""}
              placeholder="留空不检查" onChange={(event) => optionsPatch({ depth: event.target.value === "" ? null : Number(event.target.value) })} />
              <span className="text-muted">{depthHelp}</span></label>
            <label className="text-xs">每条正则的等待上限（毫秒）<input className="input" type="number" min="1" value={timeout}
              onChange={(event) => setTimeoutText(event.target.value)} /><span className="text-muted">{timeoutHelp}</span></label>
          </div>
          <label className="block text-xs"><span className="flex items-center gap-2"><input type="checkbox" checked={options.isEdit}
            onChange={(event) => optionsPatch({ isEdit: event.target.checked })} />把原文当成编辑后的消息</span><span className="text-muted">{editHelp}</span></label>
          <label className="block text-xs">测试用占位符值（宏）<textarea className="textarea font-mono" rows={2} value={state.macroText}
            onChange={(event) => update({ macroText: event.target.value }, false)} />
            <span className="text-muted">{macroHelp}</span></label>
        </details>
        <div className="flex gap-2">
          {running ? <button className="btn" onClick={() => pending.current?.abort()}>取消测试</button>
            : <button className="btn btn-primary" onClick={() => void run()} disabled={!work.ready}>运行测试</button>}
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        </div>
      </section>
      <section className="card space-y-3 p-4" aria-label="测试结果预览">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">测试结果</h2>
          {report && <span role="status" className={stale
            ? "rounded border border-danger bg-danger/15 px-2 py-1 text-sm font-semibold text-danger"
            : "text-xs text-muted"}>{stale ? "上次结果已过期" : running ? "正在测试，暂显示上次结果" : "当前配置的结果"}</span>}
        </div>
        {stale && <p className="rounded border-l-4 border-danger bg-danger/10 p-2 text-sm">
          原文、测试设置或所用资源已修改。下方来自上次运行，点「运行测试」查看当前结果。
        </p>}
        {!report && <p className="text-sm text-muted">选择要测的正则并填入原文，点击「运行测试」后在这里查看结果。</p>}
        <div className="flex flex-wrap items-center gap-2">
          {Object.entries(views).map(([preview, label]) => <button key={preview}
            className={"btn " + (state.preview === preview ? "btn-primary" : "")} aria-pressed={state.preview === preview}
            onClick={() => update({ preview: preview as keyof typeof views })}>{label}</button>)}
          {report && report.items.length > 1 && <select className="input ml-auto max-w-32" aria-label="对比布局" value={state.layout}
            onChange={(event) => update({ layout: event.target.value as typeof state.layout })}>
            <option value="columns">并排比较</option><option value="rows">纵向排列</option><option value="switch">切换查看</option>
          </select>}
        </div>
        {state.preview === "player" && <div className="flex flex-wrap items-center gap-2">
          <button className="btn" onClick={() => update({ width: 390 })}>手机宽度</button>
          <button className="btn" onClick={() => update({ width: 1040 })}>桌面宽度</button>
          <label className="text-xs">预览宽度 <input className="input inline-block w-24" type="number" min="240" max="1920" value={state.width}
            onChange={(event) => { if (event.target.value !== "") update({ width: Number(event.target.value) }); }} /></label>
          <select className="input max-w-28" aria-label="预览背景" value={state.theme}
            onChange={(event) => update({ theme: event.target.value as typeof state.theme })}>
            <option value="light">浅色背景</option><option value="dark">深色背景</option>
          </select>
        </div>}
        {report && <p className="text-xs text-muted">{state.preview === "source" ? "显示这次所选检查方式的替换结果，保留 HTML 等原始文字。"
          : state.preview === "ai" ? "显示正则处理后要交给模型的文字。实际发送时，客户端还会加入聊天上下文。"
          : "在预览里显示玩家可看到的内容。调整宽度和背景可以比较不同屏幕的效果。"}</p>}
        {report && state.layout === "switch" && report.items.length > 1 &&
          <select className="input" aria-label="查看对比方案" value={visibleResult} onChange={(event) => setVisibleResult(Number(event.target.value))}>
            {report.items.map(({ name }, index) => <option key={index} value={index}>{name}</option>)}
          </select>}
        <div className={state.layout === "columns" ? "grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]" : "grid gap-3"}>
          {report?.items.map(({ name, value, protocolReport }, index) => (state.layout !== "switch" || visibleResult === index) && <article className="min-w-0 space-y-3 border-t border-border pt-2" key={index}>
            <h3 className="text-sm font-semibold">{reportName(name)}</h3>
            {state.preview === "source" && <p className="text-xs text-muted">
              {stages[value.options.stage]} · 匹配 {value.steps.filter(({ stage }) => stage === value.options.stage)
                .reduce((count, { result }) => count + (result?.matches.length ?? 0), 0)} 次
            </p>}
            {report.expected !== null && <p className="text-xs">
              {value.steps.some(({ stage, error }) => stage === value.options.stage && error) ? "运行错误，无法判断预期。" :
                value.source === report.expected ? "与预期输出一致。" : "与预期输出不同。"}
            </p>}
            {state.purpose === "protocol" && protocolReport && <div className="space-y-1 rounded bg-panel-2 p-2 text-xs" aria-label="输出协议验证结果">
              <p>{protocolReport.protocol} · {protocolReport.verdict}</p>
              {protocolReport.inputIssues.length > 0 && <div><p className="font-medium">原文格式</p>
                <ul className="list-disc pl-4">{protocolReport.inputIssues.map((part, index) => <li key={index}>{part}</li>)}</ul>
              </div>}
              {protocolReport.captureIssues.length > 0 && <div><p className="font-medium">正则提取到的内容</p>
                <ul className="list-disc pl-4">{protocolReport.captureIssues.map((part, index) => <li key={index}>{part}</li>)}</ul>
              </div>}
            </div>}
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={() => refer({ name: reportName(name), input: value.input, options: value.options,
                output: value[state.preview], expected: report.expected ?? undefined, protocolReport })}>{stale ? "把上次结果加入 AI 参考" : "发送结果到 AI 参考"}</button>
              <button className="btn" onClick={() => referProtocol({ name: reportName(name), input: value.input, options: value.options,
                output: value[state.preview], expected: report.expected ?? undefined, protocolReport })}>{stale ? "把上次结果发到协同创作" : "发送结果到协同创作"}</button>
            </div>
            {state.preview === "player" && active && visible
              ? <Suspense fallback={<p className="text-xs text-muted">加载预览…</p>}>
                <PlayerPreview text={value.player} width={Math.min(1920, Math.max(240, state.width))} theme={state.theme} />
              </Suspense>
              : state.preview !== "player" && <RegexTextEditor label={views[state.preview]} value={value[state.preview]} rows={7} />}
            {Object.entries(stages).map(([stage, label]) => {
              const steps = value.steps.filter((step) => step.stage === stage);
              return steps.length > 0 && <details key={stage} className="space-y-1">
                <summary className="cursor-pointer text-xs">运行详情 · {label} · {steps.length} 条
                  {steps.some(({ error }) => error) && " · 有执行错误"}</summary>
                {steps.map((step, stepIndex) => <div className="flex min-w-0 items-start gap-2" key={step.key}>
                  <span className="pt-2 text-xs">{stepIndex + 1}</span>
                  <div className="min-w-0 flex-1"><StepDetails step={step} refer={() => refer({
                    name: reportName(name) + " / " + step.name, input: step.input, options: { ...value.options, stage: step.stage }, step,
                    expected: report.expected ?? undefined, protocolReport,
                  })} /></div>
                </div>)}
              </details>;
            })}
          </article>)}
        </div>
      </section>
      {libraryOpen && active && visible && <RegexTemplates templates={templates} state={state} saveTemplates={saveTemplates} load={load}
        draft={libraryOpen === true ? undefined : libraryOpen} onClose={() => setLibraryOpen(undefined)} />}
    </div>
  </div>;
}
