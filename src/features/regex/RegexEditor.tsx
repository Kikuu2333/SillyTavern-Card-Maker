import { useMemo } from "react";
import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { RegexResource, RegexScript, RegexSample } from "../../types/regex";
import { compileRegex, depthConfigurationError } from "./regexTestEngine";
import { RegexTextEditor } from "./RegexTextEditor";
import type { RegexAiSelection } from "./regexAiOperations";
import { RegexTester } from "./RegexTester";

const switches = [
  ["disabled", "停用这条规则"], ["markdownOnly", "只改玩家看到的内容"], ["promptOnly", "只改发给模型的内容"],
  ["runOnEdit", "修改已有消息时也运行"],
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
        <RegexTextEditor label="要匹配的文字（正则表达式）" value={script.findRegex} rows={3}
          onChange={(value) => onChange({ findRegex: value })} onSelection={(start, end) => selection("findRegex", start, end)} />
        <p className="text-xs text-muted">在这里写匹配规则，例如 <code>等级：(\\d+)</code>。可在下方用原文确认匹配范围。</p>
        {syntaxError && <p className="text-xs text-danger" role="alert">{syntaxError}</p>}
        {!validateExpression && <p className="text-xs text-muted">这条规则用到了占位符。可在测试的高级设置中填入测试值再验证。</p>}
        <RegexTextEditor label="替换内容" value={script.replaceString} rows={8}
          onChange={(value) => onChange({ replaceString: value })} onSelection={(start, end) => selection("replaceString", start, end)} />
        <p className="text-xs text-muted">这里填写命中后要换成的文字或美化代码。用 $1、$2 引用正则括号捕获的内容，留空会删掉匹配文字。</p>
        <label className="block">
          <span className="label">从捕获文字里去掉指定内容（每行一项）</span>
          <textarea className="textarea font-mono" rows={3} value={script.trimStrings.join("\n")} spellCheck={false}
            onChange={(event) => onChange({ trimStrings: event.target.value ? event.target.value.split("\n") : [] })} />
          <span className="text-xs text-muted">只有要去掉捕获中的固定文字时才填。留空保留原捕获内容。</span>
        </label>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
          <legend className="label mb-2">对哪些消息运行</legend>
          <p className="w-full text-xs text-muted">只选这条正则要处理的消息来源。用来美化模型回复时选「AI 输出」。</p>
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
        <p className="text-xs text-muted">两个「只改」都不选时会处理普通消息。两项都选时各处理一份。停用会保留规则但暂停使用，编辑已有消息默认不重跑。</p>
        <details className="space-y-2 rounded border border-border p-2">
          <summary className="cursor-pointer text-sm">高级生效条件</summary>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="label">查找规则里的占位符（宏）</span>
              <select className="input" value={String(script.substituteRegex)}
                onChange={(event) => onChange({ substituteRegex: Number(event.target.value) })}>
                <option value={0}>原样保留</option>
                <option value={1}>填入占位符的值</option>
                <option value={2}>填值并当作普通文字匹配</option>
                {!["0", "1", "2"].includes(String(script.substituteRegex)) &&
                  <option value={String(script.substituteRegex)}>未知值 {String(script.substituteRegex)}（保留）</option>}
              </select>
              <span className="text-xs text-muted">没有占位符时保持原样。若值含括号、点等符号，选普通文字以免它们被当成规则。</span>
            </label>
            {(["minDepth", "maxDepth"] as const).map((key) => (
              <label key={key}>
                <span className="label">{key === "minDepth" ? "离聊天末尾的最小位置" : "离聊天末尾的最大位置"}</span>
                <input className="input" type="number" step="1" placeholder="留空不限" value={script[key] ?? ""}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    if (!input.validity.badInput) onChange({ [key]: input.value === "" ? null : Number(input.value) });
                  }} />
                <span className="text-xs text-muted">用于限制消息离聊天末尾的距离。留空表示这一侧不限。</span>
              </label>
            ))}
          </div>
        </details>
        {depthError && <p className="text-xs text-danger" role="alert">{depthError}</p>}
      </section>
      <RegexTester resource={resource} onSamples={onSamples} />
    </div>
  );
}
