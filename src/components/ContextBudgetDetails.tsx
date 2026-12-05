import { CONTEXT_LABELS, type ContextBudget } from "../ai/contextBudget";
import type { UsageInfo } from "../ai/sse";

const format = (value: number) => value.toLocaleString("zh-CN");

export function ContextBudgetDetails({ budget, usage }: { budget: ContextBudget; usage?: UsageInfo }) {
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span>估算输入 {format(budget.input)}</span>
        <span>输出预留 {format(budget.outputReserve)}</span>
        <span>窗口 {format(budget.window)}</span>
      </div>
      {budget.excess > 0 && <p className="text-danger">预计超出 {format(budget.excess)} Token</p>}
      <dl className="space-y-1">
        {budget.categories.map(({ category, tokens }) => (
          <div key={category} className="flex justify-between gap-2 text-muted">
            <dt>{CONTEXT_LABELS[category]}</dt><dd>{format(tokens)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted">发送前估算（无模型分词器），单位为 Token。</p>
      {usage && <ApiUsageDetails usage={usage} />}
    </div>
  );
}

export function ApiUsageDetails({ usage }: { usage: UsageInfo }) {
  const fields = [
    ["输入", usage.prompt],
    ["输出", usage.completion],
    ["缓存读取", usage.cached],
    ["缓存写入", usage.cacheWrite],
    ["推理", usage.reasoning],
  ] as const;
  const available = fields.filter(([, value]) => value !== undefined);
  if (!available.length) return null;
  return (
    <p className="border-t border-border pt-2 text-xs text-muted">
      API 实际用量 · {available.map(([name, value]) => `${name} ${format(value!)}`).join(" · ")} Token
    </p>
  );
}
