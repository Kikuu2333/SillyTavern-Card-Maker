import { useEffect, useRef, useState } from "react";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { RegexResource, RegexSample, RegexTestOptions, RegexTestResult } from "../../types/regex";
import { genId } from "../../utils/id";
import { defaultTestOptions } from "./regexData";
import { sampleResult } from "./regexAiOperations";
import { runRegexTest } from "./runRegexTest";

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
  const [result, setResult] = useState<{ value: RegexTestResult; input: string; expected: RegexSample }>();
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
      setResult({ value, input, expected: expectedOutput });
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

  return (
    <section className="card space-y-3 p-4" aria-label="单条正则测试">
      <h3 className="text-sm font-semibold">单条正则测试</h3>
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
          <input type="checkbox" checked={hasExpected} onChange={(event) => setHasExpected(event.target.checked)} /> 对比预期输出
        </label>
        {hasExpected && <label className="block">
          <span className="label">预期输出</span>
          <textarea className="textarea font-mono" aria-label="预期输出" rows={3} value={expected} onChange={(event) => setExpected(event.target.value)} />
        </label>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className="label">处理层</span>
            <select className="input" value={options.stage} onChange={(event) =>
              setOptions({ ...options, stage: event.target.value as RegexTestOptions["stage"] })}>
              <option value="direct">直接测试表达式</option>
              <option value="message">普通消息</option>
              <option value="display">显示层</option>
              <option value="prompt">提示词层</option>
            </select>
          </label>
          <label>
            <span className="label">消息来源</span>
            <select className="input" value={options.placement} disabled={options.stage === "direct"}
              onChange={(event) => setOptions({ ...options, placement: Number(event.target.value) })}>
              {REGEX_PLACEMENTS.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
              {additionalPlacements.map((value) => <option key={value} value={value}>其他位置 {value}</option>)}
            </select>
          </label>
          <label>
            <span className="label">模拟消息深度</span>
            <input className="input" type="number" step="1" value={options.depth ?? ""} placeholder="留空不模拟"
              disabled={options.stage === "direct"} onChange={(event) =>
                setOptions({ ...options, depth: event.target.value === "" ? null : Number(event.target.value) })} />
          </label>
          <label>
            <span className="label">超时（毫秒）</span>
            <input className="input" type="number" min="1" step="1" value={timeout}
              onChange={(event) => setTimeoutText(event.target.value)} />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={options.stage === "direct"} checked={options.isEdit}
            onChange={(event) => setOptions({ ...options, isEdit: event.target.checked })} /> 模拟编辑后的消息
        </label>
        <label className="block">
          <span className="label">模拟宏值（JSON）</span>
          <textarea className="textarea font-mono" aria-label="模拟宏值（JSON）" rows={2} value={macroText}
            onChange={(event) => setMacroText(event.target.value)} spellCheck={false} />
        </label>
      </fieldset>
      <p className="text-xs text-muted">按 SillyTavern 消息条件模拟单条脚本。宏仅使用上方提供的文本值。直接测试会跳过应用条件。</p>
      {busy
        ? <button className="btn" onClick={() => pending.current?.abort()}>取消测试</button>
        : <button className="btn btn-primary" onClick={() => void run()}>运行测试</button>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {result && <RegexTestReport result={result.value} input={result.input} expected={result.expected} />}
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
        未提供模拟值的宏：{result.unresolvedMacros.join("、")}。
      </p>}
      {count > 0 && (
        <details open>
          <summary className="cursor-pointer text-sm">匹配范围和捕获组（UTF-16，起点含，终点不含）</summary>
          <ol className="mt-2 max-h-60 space-y-1 overflow-y-auto text-xs">
            {result.matches.slice(page * pageSize, (page + 1) * pageSize).map(({ start, end, text, captures, named }, index) => (
              <li className="break-all rounded bg-panel-2 p-1.5 font-mono" key={start + ":" + index}>
                [{start}, {end}) {JSON.stringify({ match: text, captures, named })}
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
