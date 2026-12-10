import { useEffect, useRef, useState } from "react";
import { ResourceRelationshipHelp } from "./ResourceRelationshipHelp";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { impacts, impactSummary } from "./protocolRelations";
import { linkedResourcesToCheck, runProtocolReviewTests, type ReviewTest } from "./protocolReviewTests";
import { useProtocols } from "./protocolContext";
import { protocolKindNames, type useProtocolAuthoring } from "./useProtocolAuthoring";
import type { PlanResource, ProtocolPlan } from "./protocolPlan";

type Authoring = ReturnType<typeof useProtocolAuthoring>;

export function ProtocolAuthoringSettings({ ai }: { ai: Authoring }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const { notice, error, retrySave } = useProtocols();
  const items = ai.items.filter(({ key, label }) =>
    (!onlySelected || ai.references.includes(key)) && (label + " " + key).toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-2 border-b border-border px-3 py-2 text-xs" aria-label="协同创作设置">
    <h2 className="text-sm font-semibold">跨资源协同创作</h2>
    <p className="text-muted">需要一起修改协议、世界书或正则时，先选参考与可改资源，再描述目标并生成计划。</p>
    <details className="space-y-2">
      <summary className="cursor-pointer font-medium">怎么发起并审核协同计划？</summary>
      <ol className="list-decimal space-y-1 pl-4 text-muted">
        <li>勾选要给 AI 看见的参考。要更新已有资源，再给该资源勾选「可编辑」。</li>
        <li>说明目标，例如「把状态栏里的序列改成等级，并继续识别旧字段名」。点击「生成协同计划」。</li>
        <li>展开查看每项修改前后和影响范围，核对后应用整批。方案有误可拒绝。</li>
      </ol>
      <ResourceRelationshipHelp />
    </details>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn" onClick={() => setOpen(true)}>协同参考与编辑范围</button>
      <span>{ai.references.length} 项参考 · {ai.allowed.length} 项可编辑</span>
    </div>
    {ai.result && <label>工作台结果「{ai.result.name}」 <select className="input" value={ai.resultMode}
      onChange={(event) => ai.setResultMode(event.target.value as typeof ai.resultMode)}>
      <option value="off">这次不发送</option><option value="summary">只发送测试摘要</option><option value="full">发送原文、结果和提取的文字</option>
    </select></label>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-danger">{error} <button className="btn" onClick={retrySave}>重试保存</button></p>}
    {open && <WorldBookDialog title="协同参考与编辑范围" close={() => setOpen(false)} wide>
      <div className="space-y-2">
        <p className="text-xs text-muted">「参考」只让 AI 读资料。「可编辑」允许 AI 提出修改，实际写入仍需你的确认。选世界书目录可授权新增条目，要改旧条目请单独选中它。</p>
        <input className="input" placeholder="搜索资源名称或编号" aria-label="搜索协同资源" value={query}
          onChange={(event) => setQuery(event.target.value)} />
        <label className="flex items-center gap-2"><input type="checkbox" checked={onlySelected}
          onChange={(event) => setOnlySelected(event.target.checked)} />仅显示已选</label>
        <ul className="max-h-[50vh] divide-y divide-border overflow-auto">
          {items.map(({ key, label, kind }) => <li key={key} className="flex flex-wrap items-center gap-3 py-2" title={key}>
            <span className="min-w-32 flex-1 break-words">{label}</span>
            <label className="flex items-center gap-1"><input type="checkbox" checked={ai.references.includes(key)}
              aria-label={"参考 " + label} onChange={() => ai.toggleReference(key)} />参考</label>
            {kind !== "template" && kind !== "sample" &&
              <label className="flex items-center gap-1"><input type="checkbox" checked={ai.allowed.includes(key)}
                aria-label={"允许编辑 " + label} onChange={() => ai.toggleAllowed(key)} />可编辑</label>}
          </li>)}
          {!items.length && <li className="py-2 text-muted">暂无符合范围的资源。</li>}
        </ul>
        <button className="btn btn-primary" onClick={() => setOpen(false)}>完成选择</button>
      </div>
    </WorldBookDialog>}
  </section>;
}

const readable = (value: unknown) => value === undefined ? "—" : typeof value === "string" ? value : JSON.stringify(value, null, 2);

function Difference({ row }: { row: PlanResource }) {
  return <details className="rounded border border-border p-2">
    <summary className="cursor-pointer break-words">
      {protocolKindNames[row.kind]} · {row.name || "未命名"} · {row.changes.length} 项变更{row.deleted && " · 删除"}
    </summary>
    <p className="my-1 break-all font-mono text-xs text-muted">{row.id}</p>
    <div className="mt-2 space-y-3">
      {row.changes.map(({ path, before, after }) => <details key={path} className="border-t border-border pt-2">
        <summary className="cursor-pointer break-all font-mono text-xs">{path}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {[["修改前", before], ["修改后", after]].map(([label, value], index) => <div className="min-w-0 rounded bg-panel-2 p-2" key={index}>
            <p className="text-xs text-muted">{String(label)}</p>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{readable(value)}</pre>
          </div>)}
        </div>
      </details>)}
    </div>
  </details>;
}

function RawPlanJson({ json }: { json: string }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(json);
      setNotice("已复制原始 JSON。");
    } catch {
      setNotice("剪贴板不可用。可选中下方 JSON 手动复制。");
    }
  }
  return <details className="space-y-2 rounded border border-border p-2">
    <summary className="cursor-pointer font-medium">查看模型最终 JSON</summary>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn" onClick={() => void copy()}>复制原始 JSON</button>
      <span role="status" className="text-xs text-muted">{notice}</span>
    </div>
    <pre aria-label="模型最终 JSON" className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-panel-2 p-2 text-xs">{json}</pre>
  </details>;
}

export function ProtocolReview({ plan, rawJson, close, confirm }: {
  plan: ProtocolPlan; rawJson?: string; close(): void; confirm(): void;
}) {
  const { notice } = useProtocols();
  const [approved, setApproved] = useState<string[]>([]);
  const [risk, setRisk] = useState(false);
  const [results, setResults] = useState<ReviewTest[]>();
  const [running, setRunning] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const unreviewed = linkedResourcesToCheck(plan);

  async function runTests() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    setRisk(false);
    try {
      const report = await runProtocolReviewTests(plan, controller.signal);
      if (!controller.signal.aborted) setResults(report);
    } catch (error) {
      if (!controller.signal.aborted) setResults([{ name: "测试失败", pass: false, details: [String(error)] }]);
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  const testFailed = results?.some(({ pass }) => !pass) ?? false;
  const steps = [...new Set(plan.rows.map(({ kind }) => kind === "entry" ? "book" : kind === "group" ? "script" : kind))];
  const before = impacts(plan.before, plan.rows);
  const after = impacts(plan.after, plan.rows);
  const labels = [...new Set([...impactSummary(before), ...impactSummary(after)])];
  const shared = [...new Set([...before.cards, ...after.cards].map(({ id }) => id))].length > 1 ||
    before.groups.length > 0 || before.entries.length > 1;
  const needsRisk = shared || plan.destructive || unreviewed.length > 0 || testFailed;
  return <WorldBookDialog title="协同操作计划" close={close} wide>
    <div className="space-y-3 text-sm">
      {plan.summary && <p className="whitespace-pre-wrap break-words">{plan.summary}</p>}
      {plan.errors.map((error) => <p key={error} className="text-danger" role="alert">{error}</p>)}
      {plan.errors.length > 0 && rawJson !== undefined && <RawPlanJson json={rawJson} />}
      {!plan.errors.length && !plan.rows.length && <p>计划没有实际变化。</p>}
      {plan.rows.length > 0 && <>
        <p className="text-xs text-muted">点击资源名可展开改动，再点字段查看修改前后。逐项确认后才会应用到工作区。</p>
        <section className="rounded bg-panel-2 p-3" aria-label="影响范围">
          <p className="font-medium">影响范围 {shared && "· 涉及共享资源"}</p>
          {labels.length ? <ul className="mt-1 space-y-1 text-xs">{labels.map((label) => <li key={label}>{label}</li>)}</ul> :
            <p className="text-xs text-muted">暂无其他资源引用。</p>}
          {plan.destructive && <p className="mt-2 text-danger">本计划包含删除。</p>}
          {unreviewed.map((item) => <p className="mt-1 text-xs text-danger" key={item}>{item}</p>)}
        </section>
        {(before.scripts.length > 0 || after.scripts.length > 0) && <section className="space-y-2" aria-label="计划预检">
          <button className="btn" disabled={running} onClick={() => void runTests()}>
            {running ? "正在预检…" : "预检协议正则及保留样本"}
          </button>
          {results && (results.length ? <ul className="space-y-1 text-xs">{results.map(({ name, pass, details }, index) =>
            <li key={index} className={pass ? "" : "text-danger"}>{name} · {pass ? "通过" : details.join(" ")}</li>)}</ul>
            : <p className="text-xs text-muted">没有可预检的绑定正则或样本。</p>)}
        </section>}
        {steps.map((step) => <section key={step} className="space-y-2" aria-label={protocolKindNames[step]}>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={approved.includes(step)} onChange={(event) =>
              setApproved(event.target.checked ? [...approved, step] : approved.filter((id) => id !== step))} />
            已审核{step === "script" ? "正则及组" : protocolKindNames[step]}变更
          </label>
          {plan.rows.filter(({ kind }) => kind === step || step === "book" && kind === "entry" || step === "script" && kind === "group")
            .map((row) => <Difference key={JSON.stringify([row.kind, row.parentId, row.id])} row={row} />)}
        </section>)}
        {needsRisk && <label className="flex items-center gap-2">
          <input type="checkbox" checked={risk} onChange={(event) => setRisk(event.target.checked)} />确认影响范围及删除项
        </label>}
      </>}
      {notice && <p role="status" className="text-muted">{notice}</p>}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={!!plan.errors.length || !steps.length || steps.length !== approved.length ||
          (needsRisk && !risk) || running} onClick={confirm}>确认并应用整批</button>
        <button className="btn" onClick={close}>拒绝计划</button>
      </div>
    </div>
  </WorldBookDialog>;
}
