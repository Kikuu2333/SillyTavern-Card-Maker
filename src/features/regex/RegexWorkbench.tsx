import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useProtocols } from "../protocol/protocolContext";
import { protocolSample, protocolSampleKinds, type ProtocolSampleKind } from "../protocol/protocolFormat";
import { diagnoseProtocolRun, type ProtocolRunReport } from "../protocol/protocolTest";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexSample, RegexTestOptions, RegexTestTarget, RegexTextTemplate } from "../../types/regex";
import { reorderItems } from "./regexData";
import { RegexTemplates } from "./RegexTemplates";
import { RegexTextEditor } from "./RegexTextEditor";
import { runRegexTest } from "./runRegexTest";
import type { useRegexWorkbench } from "./useRegexWorkbench";
import { newScenario, parseTestMacros } from "./workbenchData";
import { resolveWorkbenchTargets, runWorkbench, type WorkbenchRun, type WorkbenchStep } from "./workbenchEngine";

const PlayerPreview = lazy(() => import("./RegexPlayerPreview").then((module) => ({ default: module.RegexPlayerPreview })));
const stages = { direct: "直接测试", message: "普通消息", display: "显示层", prompt: "提示词层" } as const;
const views = { source: "替换源码", player: "玩家视图", ai: "AI 视图" } as const;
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
      <RegexTextEditor label="本步输入" value={step.input} rows={3} />
      {result && <>
        {result.unresolvedMacros.length > 0 && <p className="text-muted">未解析宏 {result.unresolvedMacros.join("、")}</p>}
        {count > 0 && <ol className="max-h-48 space-y-1 overflow-auto font-mono">
          {result.matches.slice(page * 25, page * 25 + 25).map(({ start, end, text, captures, named }, index) =>
            <li className="break-all" key={index}>[{start}, {end}) {JSON.stringify({ match: text, captures, named })}</li>)}
        </ol>}
        {count > 25 && <div className="flex items-center gap-2">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          {page + 1} / {Math.ceil(count / 25)}
          <button className="btn" disabled={(page + 1) * 25 >= count} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
        <RegexTextEditor label="本步输出" value={result.output} rows={4} />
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
  const protocol = protocols.find(({ id }) => id === state.protocolId);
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
  const [report, setReport] = useState<{ items: { name: string; value: WorkbenchRun; protocolReport?: ProtocolRunReport }[]; expected: string | null; state: typeof state; protocolRevision?: number }>();
  const [visibleResult, setVisibleResult] = useState(0);
  const [sample, setSample] = useState<{ scriptId: string; id: string; value: RegexSample }>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const script = library.entries.find(({ id }) => id === state.scriptId);
  const template = templates.find(({ id }) => id === state.templateId);
  const options = { ...state.options, stage: state.stage };
  const matchesSample = sample?.scriptId === script?.id && sample?.value.input === state.input;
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
    const scenarios = state.mode === "compare" ? state.scenarios : [{
      name: state.mode === "single" ? script?.script.scriptName || "单条测试" : "连续执行",
      targets: state.mode === "single" ? script ? [scriptTarget(script.id)] : [] : state.sequence,
    }];
    if (!scenarios.length || scenarios.some(({ targets }) => !targets.length)) {
      setError("请为每个测试方案选择至少一个目标。");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    try {
      const config = getOptions();
      const limit = Number(timeout);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_147_483_647) throw new Error("请输入有效的超时毫秒数。");
      const resolved = scenarios.map(({ name, targets }) => {
        const scripts = resolveWorkbenchTargets(library, cards, targets);
        if (!scripts.length) throw new Error("「" + name + "」没有可执行的正则。");
        return { name, scripts };
      });
      const items = [];
      for (let index = 0; index < resolved.length; index += 2) {
        items.push(...await Promise.all(resolved.slice(index, index + 2).map(async ({ name, scripts }) => {
          const value = await runWorkbench(scripts, state.input, config, runRegexTest, limit, controller.signal);
          return { name, value, protocolReport: protocol ? diagnoseProtocolRun(protocol, value, library,
            state.protocolAliases === true, state.protocolExpectation ?? "valid") : undefined };
        })));
      }
      controller.signal.throwIfAborted();
      const expected = state.mode === "single" && matchesSample && sample &&
        sample.value.options.stage === config.stage && sample.value.options.placement === config.placement &&
        sample.value.options.depth === config.depth && sample.value.options.isEdit === config.isEdit &&
        JSON.stringify(sample.value.options.macros) === JSON.stringify(config.macros) ? sample.value.expected : null;
      setVisibleResult(0);
      setReport({ items, expected, state, protocolRevision: protocol?.revision });
    } catch (reason) {
      setError(controller.signal.aborted ? "已取消本次测试。" : reason instanceof Error ? reason.message : String(reason));
      controller.abort();
    } finally {
      pending.current = null;
      setRunning(false);
    }
  }

  const loadedSample = matchesSample ? sample?.id ?? "" : "";
  const viewChanged = report && (report.protocolRevision !== protocol?.revision ||
    (["input", "stage", "mode", "scriptId", "sequence", "scenarios", "options", "macroText", "protocolId",
      "protocolAliases", "protocolExpectation"] as const).some((key) => report.state[key] !== state[key]));
  return <div className={visible ? "min-h-0 flex-1 overflow-auto p-4" : "hidden"}>
    <div className="mx-auto max-w-[1400px] space-y-4">
      <section className="card space-y-3 p-4" aria-label="统一正则测试工作台">
        <div className="flex flex-wrap gap-2">
          {([["single", "单条测试"], ["sequence", "连续执行"], ["compare", "独立对比"]] as const).map(([mode, label]) =>
            <button className={"btn " + (state.mode === mode ? "btn-primary" : "")} aria-pressed={state.mode === mode}
              key={mode} onClick={() => update({ mode })}>{label}</button>)}
          <button className="btn ml-auto" onClick={() => setLibraryOpen(true)}>公共原文模板库</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input max-w-sm" aria-label="调用公共原文模板" value={template?.id ?? ""} onChange={(event) => {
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
        {(protocols.length > 0 || state.protocolId) && <div className="flex flex-wrap items-end gap-2 rounded border border-border p-2">
          <label className="text-xs">验证输出协议<select className="input" value={state.protocolId ?? ""}
            onChange={(event) => update({ protocolId: event.target.value || undefined, protocolExpectation: "valid" })}>
            <option value="">关闭协议验证</option>
            {state.protocolId && !protocol && <option value={state.protocolId}>失效协议 · {state.protocolId}</option>}
            {protocols.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          {protocol && <>
            <label className="text-xs">样本类型<select className="input" value={sampleKind}
              onChange={(event) => setSampleKind(event.target.value as ProtocolSampleKind)}>
              {Object.entries(protocolSampleKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <button className="btn" onClick={loadProtocolSample}>生成协议测试原文</button>
            <label className="text-xs">协议测试预期<select className="input" value={state.protocolExpectation ?? "valid"}
              onChange={(event) => update({ protocolExpectation: event.target.value === "invalid" ? "invalid" : "valid" })}>
              <option value="valid">原文与捕获应通过</option><option value="invalid">预期检出无效原文</option>
            </select></label>
            <label className="flex items-center gap-1 self-center text-xs"><input type="checkbox" checked={state.protocolAliases ?? false}
              onChange={(event) => update({ protocolAliases: event.target.checked })} />接受旧字段别名</label>
          </>}
        </div>}
        <RegexTextEditor label="测试原文" value={state.input} rows={5} onChange={(input) => update({ input }, false)} />
        {state.mode === "single" && <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">测试正则<select className="input" aria-label="测试正则" value={script?.id ?? ""} onChange={(event) => update({ scriptId: event.target.value })}>
            <option value="">选择一条正则</option>
            {library.entries.map(({ id, script: item }) => <option key={id} value={id}>{item.scriptName || "未命名"} · {id.slice(0, 8)}</option>)}
          </select></label>
          {script && <label className="text-xs">专属样本快照<select className="input" value={loadedSample} onChange={(event) => {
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
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <label className="text-xs">源码处理层<select className="input" value={state.stage}
            onChange={(event) => update({ stage: event.target.value as RegexTestOptions["stage"] })}>
            {Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label className="text-xs">消息来源<select className="input" value={options.placement}
            onChange={(event) => optionsPatch({ placement: Number(event.target.value) })}>
            {REGEX_PLACEMENTS.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
            {!REGEX_PLACEMENTS.some(({ value }) => value === options.placement) &&
              <option value={options.placement}>其他位置 {options.placement}</option>}
          </select></label>
          <label className="text-xs">模拟消息深度<input className="input" type="number" step="1" value={options.depth ?? ""}
            placeholder="留空不模拟" onChange={(event) => optionsPatch({ depth: event.target.value === "" ? null : Number(event.target.value) })} /></label>
          <label className="text-xs">每步超时（毫秒）<input className="input" type="number" min="1" value={timeout}
            onChange={(event) => setTimeoutText(event.target.value)} /></label>
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={options.isEdit}
          onChange={(event) => optionsPatch({ isEdit: event.target.checked })} />模拟编辑消息</label>
        <label className="block text-xs">模拟宏值（JSON）<textarea className="textarea font-mono" rows={2} value={state.macroText}
          onChange={(event) => update({ macroText: event.target.value }, false)} /></label>
        <p className="text-xs text-muted">玩家视图和 AI 视图从相同的普通消息结果分别处理。直接源码测试跳过执行条件。模拟范围限所选脚本、消息位置、深度、编辑状态与自定义宏。</p>
        <div className="flex gap-2">
          {running ? <button className="btn" onClick={() => pending.current?.abort()}>取消工作台测试</button>
            : <button className="btn btn-primary" onClick={() => void run()} disabled={!work.ready}>运行工作台测试</button>}
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        </div>
      </section>
      <section className="card space-y-3 p-4" aria-label="测试结果预览">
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
          <button className="btn" onClick={() => update({ width: 390 })}>移动端 390</button>
          <button className="btn" onClick={() => update({ width: 1040 })}>桌面 1040</button>
          <label className="text-xs">预览宽度 <input className="input inline-block w-24" type="number" min="240" max="1920" value={state.width}
            onChange={(event) => { if (event.target.value !== "") update({ width: Number(event.target.value) }); }} /></label>
          <select className="input max-w-28" aria-label="预览背景" value={state.theme}
            onChange={(event) => update({ theme: event.target.value as typeof state.theme })}>
            <option value="light">浅色背景</option><option value="dark">深色背景</option>
          </select>
        </div>}
        {state.preview === "ai" && <p className="text-xs text-muted">仅显示提示词层正则处理结果。完整 API 请求还包含会话上下文与其他客户端处理。</p>}
        {viewChanged && <p className="text-xs text-muted">配置已更改。下方仍显示上次运行的结果。</p>}
        {report && state.layout === "switch" && report.items.length > 1 &&
          <select className="input" aria-label="查看对比方案" value={visibleResult} onChange={(event) => setVisibleResult(Number(event.target.value))}>
            {report.items.map(({ name }, index) => <option key={index} value={index}>{name}</option>)}
          </select>}
        <div className={state.layout === "columns" ? "grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]" : "grid gap-3"}>
          {report?.items.map(({ name, value, protocolReport }, index) => (state.layout !== "switch" || visibleResult === index) && <article className="min-w-0 space-y-3 border-t border-border pt-2" key={index}>
            <h3 className="text-sm font-semibold">{name}</h3>
            {report.expected !== null && <p className="text-xs">
              {value.steps.some(({ stage, error }) => stage === value.options.stage && error) ? "运行错误，无法判断预期。" :
                value.source === report.expected ? "与预期输出一致。" : "与预期输出不同。"}
            </p>}
            {protocolReport && <div className="space-y-1 rounded bg-panel-2 p-2 text-xs" aria-label="输出协议验证结果">
              <p>{protocolReport.protocol} · {protocolReport.verdict}</p>
              {protocolReport.inputIssues.length > 0 && <ul>{protocolReport.inputIssues.map((part, index) =>
                <li key={index}>{part}</li>)}</ul>}
              {protocolReport.captureIssues.length > 0 && <ul>{protocolReport.captureIssues.map((part, index) =>
                <li key={index}>{part}</li>)}</ul>}
            </div>}
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={() => refer({ name, input: value.input, options: value.options,
                output: value[state.preview], expected: report.expected ?? undefined, protocolReport })}>发送当前结果到 AI 参考</button>
              <button className="btn" onClick={() => referProtocol({ name, input: value.input, options: value.options,
                output: value[state.preview], expected: report.expected ?? undefined, protocolReport })}>发送结果到协同创作</button>
            </div>
            {state.preview === "player" && active && visible
              ? <Suspense fallback={<p className="text-xs text-muted">加载预览…</p>}>
                <PlayerPreview text={value.player} width={Math.min(1920, Math.max(240, state.width))} theme={state.theme} />
              </Suspense>
              : state.preview !== "player" && <RegexTextEditor label={views[state.preview]} value={value[state.preview]} rows={7} />}
            {Object.entries(stages).map(([stage, label]) => {
              const steps = value.steps.filter((step) => step.stage === stage);
              return steps.length > 0 && <details key={stage} className="space-y-1">
                <summary className="cursor-pointer text-xs">{label} · {steps.length} 步
                  {steps.some(({ error }) => error) && " · 有执行错误"}</summary>
                {steps.map((step, stepIndex) => <div className="flex min-w-0 items-start gap-2" key={step.key}>
                  <span className="pt-2 text-xs">{stepIndex + 1}</span>
                  <div className="min-w-0 flex-1"><StepDetails step={step} refer={() => refer({
                    name: name + " / " + step.name, input: step.input, options: { ...value.options, stage: step.stage }, step,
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
