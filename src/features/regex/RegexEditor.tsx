import { useMemo } from "react";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { RegexResource, RegexScript, RegexSample } from "../../types/regex";
import { compileRegex, depthConfigurationError } from "./regexTestEngine";
import { RegexTextEditor } from "./RegexTextEditor";
import type { RegexAiSelection } from "./regexAiOperations";
import { RegexTester } from "./RegexTester";

const switches = [
  ["disabled", "禁用"], ["markdownOnly", "在显示层执行"], ["promptOnly", "在提示词层执行"],
  ["runOnEdit", "编辑消息时执行"],
] as const;

export default function RegexEditor({ resource, impact, onChange, onSamples, onPrecision }: {
  resource: RegexResource;
  impact: string;
  onChange(patch: Partial<RegexScript>): void;
  onSamples(samples: RegexSample[]): void;
  onPrecision?(selection: RegexAiSelection): void;
}) {
  const { script } = resource;
  const selection = (field: RegexAiSelection["field"], start: number, end: number) => {
    if (!onPrecision || end <= start) return;
    const raw = script[field];
    // Textarea selection offsets use LF even when the imported resource retained CRLF.
    if (raw.includes("\r\n")) {
      let removed = 0, rawStart = start, rawEnd = end;
      for (let index = raw.indexOf("\r\n"); index !== -1; index = raw.indexOf("\r\n", index + 2)) {
        const offset = index - removed++;
        if (offset < start) rawStart++;
        if (offset < end) rawEnd++;
        if (offset >= end) break;
      }
      start = rawStart;
      end = rawEnd;
    }
    onPrecision({ resourceId: resource.id, field, start, end, text: raw.slice(start, end) });
  };
  const { findRegex, substituteRegex } = script;
  const validateExpression = ![1, 2].includes(Number(substituteRegex)) || !/\{\{[^{}]+\}\}/.test(findRegex);
  const syntaxError = useMemo(() => {
    if (!validateExpression) return "";
    try {
      compileRegex(findRegex);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [findRegex, validateExpression]);
  const depthError = depthConfigurationError(script);
  const unknownPlacement = [...new Set(script.placement.filter((value) =>
    !REGEX_PLACEMENTS.some((placement) => placement.value === value)))];

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="card space-y-4 p-4" aria-label="编辑正则">
        {impact && <p className="rounded bg-panel-2 p-2 text-xs text-muted">
          修改将用于以下关联。{impact}
        </p>}
        <label className="block">
          <span className="label">正则名称</span>
          <input className="input" value={script.scriptName} onChange={(event) => onChange({ scriptName: event.target.value })} />
        </label>
        {!script.scriptName.trim() && <p className="text-xs text-danger">SillyTavern 的独立导入需要脚本名称。</p>}
        <RegexTextEditor label="查找表达式" value={script.findRegex} rows={3}
          onChange={(value) => onChange({ findRegex: value })} onSelection={(start, end) => selection("findRegex", start, end)} />
        {syntaxError && <p className="text-xs text-danger" role="alert">{syntaxError}</p>}
        {!validateExpression && <p className="text-xs text-muted">在测试中填入模拟宏值后验证完整表达式。</p>}
        <RegexTextEditor label="替换内容" value={script.replaceString} rows={8}
          onChange={(value) => onChange({ replaceString: value })} onSelection={(start, end) => selection("replaceString", start, end)} />
        <label className="block">
          <span className="label">裁剪规则（每行一个字面字符串）</span>
          <textarea className="textarea font-mono" rows={3} value={script.trimStrings.join("\n")} spellCheck={false}
            onChange={(event) => onChange({ trimStrings: event.target.value ? event.target.value.split("\n") : [] })} />
        </label>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
          <legend className="label mb-2">作用对象</legend>
          {REGEX_PLACEMENTS.map(({ value, name }) => (
            <label key={value} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={script.placement.includes(value)} onChange={(event) => onChange({
                placement: event.target.checked ? [...script.placement, value] : script.placement.filter((item) => item !== value),
              })} />{name}
            </label>
          ))}
          {unknownPlacement.length > 0 && <span className="text-xs text-muted">已保留其他位置值 {unknownPlacement.join("、")}</span>}
        </fieldset>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {switches.map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={script[key]} onChange={(event) => onChange({ [key]: event.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>
            <span className="label">查找表达式宏处理</span>
            <select className="input" value={String(script.substituteRegex)}
              onChange={(event) => onChange({ substituteRegex: Number(event.target.value) })}>
              <option value={0}>原样保留</option>
              <option value={1}>替换宏</option>
              <option value={2}>替换并转义宏值</option>
              {!["0", "1", "2"].includes(String(script.substituteRegex)) &&
                <option value={String(script.substituteRegex)}>未知值 {String(script.substituteRegex)}（保留）</option>}
            </select>
          </label>
          {(["minDepth", "maxDepth"] as const).map((key) => (
            <label key={key}>
              <span className="label">{key === "minDepth" ? "最小作用深度" : "最大作用深度"}</span>
              <input className="input" type="number" step="1" placeholder="留空不限" value={script[key] ?? ""}
                onChange={(event) => {
                  const input = event.currentTarget;
                  if (!input.validity.badInput) onChange({ [key]: input.value === "" ? null : Number(input.value) });
                }} />
            </label>
          ))}
        </div>
        {depthError && <p className="text-xs text-danger" role="alert">{depthError}</p>}
      </section>
      <RegexTester resource={resource} onSamples={onSamples} />
    </div>
  );
}
