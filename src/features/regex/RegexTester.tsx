import { useEffect, useRef, useState } from "react";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { RegexResource, RegexSample, RegexTestOptions, RegexTestResult } from "../../types/regex";
import { genId } from "../../utils/id";
import { defaultTestOptions } from "./regexData";
import { sampleResult } from "./regexAiOperations";
import { runRegexTest } from "./runRegexTest";
import { testStages, stageHelp, placementHelp, depthHelp, timeoutHelp, editHelp, macroHelp } from "./regexTestText";

export function RegexTester({ resource, onSamples }: {
  resource: RegexResource;
  onSamples(samples: RegexSample[]): void;
}) {
  const [sampleId, setSampleId] = useState("");
  const [sampleName, setSampleName] = useState("");
  const [input, setInput] = useState("");
  const [expected, setExpected] = useState("");
  const [hasExpected, setHasExpected] = useState(false);
  const [options, setOptions] = useState(defaultTestOptions);
  const [macroText, setMacroText] = useState("{}");
  const [timeout, setTimeoutText] = useState("1500");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ value: RegexTestResult; expected: RegexSample; script: RegexResource["script"]; macroText: string; timeout: string }>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const additionalPlacements = [...new Set([options.placement, ...resource.script.placement])]
    .filter((value): value is number => typeof value === "number" && !REGEX_PLACEMENTS.some((known) => known.value === value));

  function readOptions(): RegexTestOptions {
    const macros: unknown = JSON.parse(macroText);
    if (!macros || typeof macros !== "object" || Array.isArray(macros) ||
        Object.values(macros).some((value) => typeof value !== "string")) {
      throw new Error("模拟宏必须是键和值均为文本的 JSON 对象。");
    }
    return { ...options, macros: macros as Record<string, string> };
  }

  function useSample(sample: RegexSample | undefined) {
    setSampleId(sample?.id ?? "");
    setSampleName(sample?.name ?? "");
    setInput(sample?.input ?? "");
    setExpected(sample?.expected ?? "");
    setHasExpected(sample?.expected != null);
    setOptions(sample?.options ?? defaultTestOptions);
    setMacroText(JSON.stringify(sample?.options.macros ?? {}, null, 2));
    setResult(undefined);
    setError("");
  }

  async function run() {
    const controller = new AbortController();
    pending.current = controller;
    const selected = resource.samples.find(({ id }) => id === sampleId);
    const expectedOutput = { ...selected, id: sampleId, name: sampleName, input,
      expected: hasExpected ? expected : null, options };
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const value = await runRegexTest(resource.script, input, readOptions(), Number(timeout), controller.signal);
      setResult({ value, expected: expectedOutput, script: resource.script, macroText, timeout });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  function saveSample() {
    try {
      const sample = {
        ...resource.samples.find(({ id }) => id === sampleId),
        id: sampleId || genId(),
        name: sampleName.trim() || "测试样本 " + (resource.samples.length + 1),
        input, expected: hasExpected ? expected : null, options: readOptions(),
      };
      onSamples(sampleId ? resource.samples.map((item) => item.id === sampleId ? sample : item) : [...resource.samples, sample]);
      setSampleId(sample.id);
      setSampleName(sample.name);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  const stale = result && (result.expected.input !== input || result.expected.expected !== (hasExpected ? expected : null) ||
    result.expected.options !== options || result.script !== resource.script || result.macroText !== macroText || result.timeout !== timeout);

  return (
    <section className="card space-y-3 p-4" aria-label="单条正则测试">
      <h3 className="text-sm font-semibold">快速试这条正则</h3>
      <p className="text-xs text-muted">粘贴一段原文，点击「运行测试」看匹配次数和替换结果。常用的原文可保存在这条正则下。</p>
      <fieldset className="min-w-0 space-y-3" disabled={busy}>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-40 flex-1">
            <span className="label">测试样本</span>
            <select className="input" aria-label="测试样本" value={sampleId} onChange={(event) =>
              useSample(resource.samples.find(({ id }) => id === event.target.value))}>
              <option value="">新样本</option>
              {resource.samples.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="min-w-40 flex-1">
            <span className="label">样本名称</span>
            <input className="input" value={sampleName} onChange={(event) => setSampleName(event.target.value)} />
          </label>
          <button className="btn" onClick={saveSample}>保存样本</button>
          <button className="btn" disabled={!sampleId} onClick={() => {
            onSamples(resource.samples.filter(({ id }) => id !== sampleId));
            useSample(undefined);
          }}>删除样本</button>
        </div>
        <label className="block">
          <span className="label">样本文本</span>
          <textarea className="textarea font-mono" aria-label="样本文本" rows={5} value={input}
            onChange={(event) => setInput(event.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={hasExpected} onChange={(event) => setHasExpected(event.target.checked)} /> 核对我预期的结果
        </label>
        {hasExpected && <label className="block">
          <span className="label">预期输出</span>
          <textarea className="textarea font-mono" aria-label="预期输出" rows={3} value={expected} onChange={(event) => setExpected(event.target.value)} />
          <span className="text-xs text-muted">填写希望得到的完整文字。程序会与实际结果逐字比较，留空表示预期结果没有文字。</span>
        </label>}
        <details className="space-y-2 rounded border border-border p-2">
          <summary className="cursor-pointer text-sm">高级设置 · {testStages[options.stage]}</summary>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">要检查哪种输出<select className="input" value={options.stage} onChange={(event) =>
              setOptions({ ...options, stage: event.target.value as RegexTestOptions["stage"] })}>
              {Object.entries(testStages).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select><span className="text-muted">{stageHelp}</span></label>
            <label className="text-xs">把原文当成哪类消息<select className="input" value={options.placement} disabled={options.stage === "direct"}
              onChange={(event) => setOptions({ ...options, placement: Number(event.target.value) })}>
              {REGEX_PLACEMENTS.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
              {additionalPlacements.map((value) => <option key={value} value={value}>其他位置 {value}</option>)}
            </select><span className="text-muted">{placementHelp}</span></label>
            <label className="text-xs">消息在聊天中的位置（深度）
              <input className="input" type="number" step="1" value={options.depth ?? ""} placeholder="留空不检查"
                disabled={options.stage === "direct"} onChange={(event) =>
                  setOptions({ ...options, depth: event.target.value === "" ? null : Number(event.target.value) })} />
              <span className="text-muted">{depthHelp}</span>
            </label>
            <label className="text-xs">每条正则的等待上限（毫秒）
              <input className="input" type="number" min="1" step="1" value={timeout}
                onChange={(event) => setTimeoutText(event.target.value)} />
              <span className="text-muted">{timeoutHelp}</span>
            </label>
          </div>
          <label className="block text-xs">
            <span className="flex items-center gap-2"><input type="checkbox" disabled={options.stage === "direct"} checked={options.isEdit}
              onChange={(event) => setOptions({ ...options, isEdit: event.target.checked })} /> 把原文当成编辑后的消息</span>
            <span className="text-muted">{editHelp}</span>
          </label>
          <label className="block text-xs">测试用占位符值（宏）
            <textarea className="textarea font-mono" rows={2} value={macroText}
              onChange={(event) => setMacroText(event.target.value)} spellCheck={false} />
            <span className="text-muted">{macroHelp}</span>
          </label>
        </details>
      </fieldset>
      {busy
        ? <button className="btn" onClick={() => pending.current?.abort()}>取消测试</button>
        : <button className="btn btn-primary" onClick={() => void run()}>运行测试</button>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {stale && <p role="status" className="rounded border-l-4 border-danger bg-danger/10 p-2 text-sm">
        上次结果已过期。原文、测试设置或正则已修改，请重新运行。
      </p>}
      {result && <RegexTestReport result={result.value} input={result.expected.input} expected={result.expected} />}
    </section>
  );
}

function RegexTestReport({ result, input, expected }: { result: RegexTestResult; input: string; expected: RegexSample }) {
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const count = result.matches.length;
  return (
    <div className="space-y-3" aria-live="polite">
      <p className="text-sm font-medium">
        {result.skipped ?? (count > 0 ? "匹配成功，共 " + count + " 次。" : "无匹配。")}
        {(expected.expected !== null || expected.expectedMatches !== undefined || expected.expectedNamed !== undefined) &&
          " " + (sampleResult(expected, result) === "通过" ? "与预期输出一致。" : "与预期输出不同或脚本未执行。")}
      </p>
      {result.unresolvedMacros.length > 0 && <p className="text-xs text-muted">
        缺少测试值的占位符：{result.unresolvedMacros.join("、")}。
      </p>}
      {count > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">查看匹配到的文字和括号捕获</summary>
          <p className="text-xs text-muted">捕获是正则括号单独提取的文字，通常可在替换内容里用 $1、$2 等引用。</p>
          <ol className="mt-2 max-h-60 space-y-1 overflow-y-auto text-xs">
            {result.matches.slice(page * pageSize, (page + 1) * pageSize).map(({ start, end, text, captures, named }, index) => (
              <li className="break-all rounded bg-panel-2 p-1.5 font-mono" key={start + ":" + index}>
                匹配到 {JSON.stringify(text)} · 位置 {start}–{end}
                {captures.length > 0 && " · 括号捕获 " + JSON.stringify(captures)}
                {Object.keys(named).length > 0 && " · 按名称捕获 " + JSON.stringify(named)}
              </li>
            ))}
          </ol>
          {count > pageSize && <div className="flex items-center gap-2">
            <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
            <span className="text-xs">{page + 1} / {Math.ceil(count / pageSize)}</span>
            <button className="btn" disabled={(page + 1) * pageSize >= count} onClick={() => setPage(page + 1)}>下一页</button>
          </div>}
        </details>
      )}
      <label className="block">
        <span className="label">原始文本</span>
        <textarea className="textarea font-mono" aria-label="原始文本" rows={4} readOnly value={input} />
      </label>
      <label className="block">
        <span className="label">替换后的完整文本</span>
        <textarea className="textarea font-mono" aria-label="替换后的完整文本" rows={6} readOnly value={result.output} />
      </label>
    </div>
  );
}
