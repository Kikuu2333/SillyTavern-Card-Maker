import { ResourceAuthorization } from "../../components/ResourceAuthorization";
import { usePresetCtx } from "../preset/presetContext";
import { ResourceTree } from "../../components/ResourceTree";
import { authoringResourceNodes } from "../chat/authoringResourceTree";
import { useRegexLibrary } from "./regexContext";
import { useEffect, useState } from "react";
import type { CharacterCard } from "../../types/character";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { regexImpactCardNames } from "./characterRegex";
import { regexPlanImpact, sampleResult, type RegexAiScope, type RegexAiChange } from "./regexAiOperations";
import { RegexTextEditor } from "./RegexTextEditor";
import type { RegexReviewTest, useRegexAuthoring } from "./useRegexAuthoring";

type Authoring = ReturnType<typeof useRegexAuthoring>;
const scopes: Record<RegexAiScope, string> = {
  any: "允许改动正则库", script: "只改当前正则", findRegex: "只改匹配规则", replaceString: "只改替换内容",
  configuration: "只改生效条件", scriptName: "只改名称", selection: "只改选中文字",
};
const actions: Record<string, string> = {
  create_script: "创建正则", update_script: "修改正则", patch_text: "局部修改", delete_script: "删除正则",
  move_script: "移动正则", create_folder: "创建文件夹", create_group: "创建正则组", set_group_members: "调整组成员及顺序",
  add_group_member: "添加组成员", remove_group_member: "移除组成员",
};

export function RegexAuthoringSettings({ ai, selected }: { ai: Authoring; selected: boolean }) {
  const [open, setOpen] = useState(false);
  const { library } = useRegexLibrary();
  return <div className="space-y-2 border-b border-border p-2">
    <p className="text-xs text-muted">先选允许改动的范围，再说想匹配什么、替换成什么。生成计划后可检查样本和改动，再确认写入。</p>
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs">修改范围 <select className="input inline-block max-w-48" value={ai.scope}
        onChange={(event) => ai.setScope(event.target.value as RegexAiScope)}>
        {Object.entries(scopes).map(([value, label]) => <option key={value} value={value}
          disabled={value !== "any" && (!selected || value === "selection" && !ai.selection)}>{label}</option>)}
      </select></label>
      <button className="btn" onClick={() => setOpen(true)}>正则创作参考</button>
    </div>
    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={ai.autoInclude}
      onChange={(event) => ai.setAutoInclude(event.target.checked)} />应用后将新正则和组加入本会话</label>
    {ai.scope === "selection" && <p className="break-all text-xs text-muted">
      {ai.selection ? ai.selection.field + " [" + ai.selection.start + ", " + ai.selection.end + ") · " +
        ai.selection.text.slice(0, 100) : "请在当前正则的编辑框里选中文字。"}
    </p>}
    <div className="flex flex-wrap gap-2 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={ai.includeReplacement}
        onChange={(event) => ai.setIncludeReplacement(event.target.checked)} />让 AI 读取完整的替换内容</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={ai.useCurrentInput}
        onChange={(event) => ai.setUseCurrentInput(event.target.checked)} />审核时测试工作台原文</label>
    </div>
    {ai.resultReferences && <label className="block truncate text-xs">测试参考 · {ai.resultReferences.name}
      <select className="input" value={ai.resultMode} onChange={(event) => ai.setResultMode(event.target.value as typeof ai.resultMode)}>
        <option value="off">关闭测试参考</option><option value="summary">发送诊断摘要</option><option value="full">发送完整输入、输出及匹配</option>
      </select>
    </label>}
    {ai.notice && <div className="flex items-center justify-between gap-1 text-xs text-muted" role="status">
      {ai.notice}<button aria-label="关闭通知" className="btn btn-ghost" onClick={ai.clearNotice}>×</button>
    </div>}
    {open && <WorldBookDialog title="正则创作参考" close={() => setOpen(false)} wide>
      <div className="space-y-2">
        <p className="text-xs text-muted">世界书仍可在聊天的「世界书参考」里按整本、目录或条目选取。手选资料全文发送。自定义模式按每项字符数节选。</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs">参考方式 <select className="input inline-block w-32" value={ai.referenceMode}
            onChange={(event) => ai.setReferenceMode(event.target.value as typeof ai.referenceMode)}>
            <option value="manual">手动选择</option><option value="custom">只发送选中资料的前一部分</option>
            <option value="full">所有资源全文</option><option value="off">关闭</option>
          </select></label>
          {ai.referenceMode === "custom" && <label className="text-xs">每项字符数 <input className="input inline-block w-28" type="number"
            min="0" value={ai.referenceLimit} onChange={(event) => ai.setReferenceLimit(Math.max(0, Number(event.target.value)))} /></label>}
        </div>
        <>
          <ResourceTree label="搜索正则创作参考" storageKey="regex-authoring-scope"
            nodes={authoringResourceNodes(ai.items, library)} channels={[...(ai.referenceMode === "manual" || ai.referenceMode === "custom" ? [{
              label: "参考", selected: new Set(ai.manual), batch: true, change: (keys: string[], on: boolean) =>
                ai.setManual(on ? [...new Set([...ai.manual, ...keys])] : ai.manual.filter((key) => !keys.includes(key))),
            }] : []), ...(ai.scope === "any" ? [{ label: "可编辑", selected: ai.editable, batch: true,
              eligible: (key: string) => ["script", "group"].includes(JSON.parse(key)[0]),
              change: ai.changeEditable,
            }] : [])]} />
          <button className="btn" onClick={() => ai.setManual([])}>清空选择</button>
        </>
      </div>
    </WorldBookDialog>}
  </div>;
}

function TestReview({ item, repair, checked, select }: {
  item: RegexReviewTest; repair(): void; checked: boolean; select(): void;
}) {
  const [open, setOpen] = useState(false);
  const status = item.error ?? (item.value ? sampleResult(item.sample, item.value) : "未执行");
  return <details className="space-y-2 rounded border border-border p-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm">{item.scriptName} · {item.sample.name} · {status}</summary>
    {item.proposed && <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={checked} onChange={select} />另存至公共模板
    </label>}
    <button className="btn" onClick={repair}>带本次结果继续修改</button>
    {open && <>
      <RegexTextEditor label="样本输入" value={item.sample.input} rows={3} />
      {item.sample.expected !== null && <RegexTextEditor label="预期输出" value={item.sample.expected} rows={3} />}
      {item.value && <>
        <p className="text-xs">实际匹配 {item.value.matches.length} 次
          {item.sample.expectedMatches !== undefined && " · 预期 " + item.sample.expectedMatches + " 次"}
          {item.value.unresolvedMacros.length > 0 && " · 未解析宏 " + item.value.unresolvedMacros.join("、")}</p>
        <RegexTextEditor label="实际输出" value={item.value.output} rows={3} />
      </>}
    </>}
  </details>;
}

function ChangePreview({ field, offset, before, after }: RegexAiChange) {
  const [open, setOpen] = useState(false);
  const show = (value: unknown) => typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);
  return <details className="space-y-1" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-xs">{field}{offset !== undefined && " · UTF-16 位置 " + offset}</summary>
    {open && <div className="grid gap-2 sm:grid-cols-2">
      <RegexTextEditor label="修改前" value={show(before)} rows={3} />
      <RegexTextEditor label="修改后" value={show(after)} rows={3} />
    </div>}
  </details>;
}

export function RegexAuthorization({ ai, cards }: { ai: Authoring; cards: readonly CharacterCard[] }) {
  const { presets } = usePresetCtx();
  const plan = ai.review!.plan;
  const impact = regexPlanImpact(plan, cards, presets ?? []);
  const operations: Record<string, string> = {
    update_script: "更新正则", patch_text: "局部修改正则", move_script: "移动正则", delete_script: "删除正则",
    set_group_members: "调整组成员及顺序", add_group_member: "添加组成员", remove_group_member: "移除组成员",
  };
  return <ResourceAuthorization title="正则计划需要额外授权" requiresRead={ai.requests.some(({ needsRead }) => needsRead)}
    authorize={ai.authorize} reject={ai.closeReview}>
    {plan.description && <p>{plan.description}</p>}
    <ul className="space-y-2">{ai.requests.map(({ key, label, operations: requested, needsRead }) => {
      const [, resourceId] = JSON.parse(key) as string[];
      return <li key={key} className="space-y-1 rounded border border-border p-2">
        <p>{label} · {requested.map((op) => operations[op] ?? op).join("、")}</p>
        {needsRead && <p className="text-muted">上一次请求未发送此资源的完整内容。</p>}
        {plan.rows.filter((row) => row.resourceId === resourceId).map(({ changes, detail }, index) =>
          <div className="text-xs" key={index}>
            {detail && <p>{detail}</p>}
            {changes?.map((change, position) => <ChangePreview key={position} {...change} />)}
          </div>)}
      </li>;
    })}</ul>
    {!!impact.cards.length && <p>影响角色卡 {regexImpactCardNames(impact.cards)}</p>}
    {!!impact.presets.length && <p>影响预设 {impact.presets.map(({ name }) => name || "未命名预设").join("、")}</p>}
    {!!impact.groups.length && <p>影响正则组 {impact.groups.map(({ name }) => name).join("、")}</p>}
    {!!plan.deleted.size && <p className="text-danger">计划包含删除。</p>}
  </ResourceAuthorization>;
}

export function RegexAiReviewDialog({ ai, cards }: { ai: Authoring; cards: readonly CharacterCard[] }) {
  const review = ai.review!;
  const { presets } = usePresetCtx();
  const [copy, setCopy] = useState(false);
  const [plan, setPlan] = useState(review.plan);
  const [tests, setTests] = useState<RegexReviewTest[]>([]);
  const [checking, setChecking] = useState(!plan.invalid);
  const [testError, setTestError] = useState("");
  const [confirmRisk, setConfirmRisk] = useState(false);
  const [saveSamples, setSaveSamples] = useState(true);
  const [asTemplates, setAsTemplates] = useState<string[]>([]);
  const [trial, setTrial] = useState(0);
  const originalImpact = regexPlanImpact(review.plan, cards, presets ?? []);
  const impact = regexPlanImpact(plan, cards, presets ?? []);
  const risks = plan.deleted.size > 0 || plan.moved.size > 1 || impact.cards.length > 0 || impact.presets.length > 0 ||
    Boolean(testError) || tests.some((item) => item.error || item.value && sampleResult(item.sample, item.value) !== "通过" &&
      (item.sample.expected !== null || item.sample.expectedMatches !== undefined || item.sample.expectedNamed !== undefined));
  useEffect(() => {
    if (plan.invalid) return;
    const controller = new AbortController();
    setChecking(true);
    setTestError("");
    setTests([]);
    setConfirmRisk(false);
    setAsTemplates([]);
    void ai.testPlan(plan, controller.signal).then((results) => {
      if (!controller.signal.aborted) setTests(results);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setTestError(String(reason));
    }).finally(() => {
      if (!controller.signal.aborted) setChecking(false);
    });
    return () => controller.abort();
  }, [plan, trial]);

  return <WorldBookDialog title="审核 AI 正则操作" close={ai.closeReview} wide>
    <div className="space-y-3">
      {plan.description && <p className="whitespace-pre-wrap break-all text-sm">{plan.description}</p>}
      {review.message && <p className="text-sm text-danger" role="alert">{review.message}</p>}
      {impact.cards.length > 0 && <p className="text-sm text-danger">影响角色卡 {regexImpactCardNames(impact.cards)}</p>}
      {impact.presets.length > 0 && <p className="text-sm text-danger">影响预设 {impact.presets.map(({ name }) => name || "未命名预设").join("、")}</p>}
      {impact.groups.length > 0 && <p className="text-xs text-muted">影响正则组 {impact.groups.map(({ name }) => name).join("、")}</p>}
      {(originalImpact.cards.length > 0 || originalImpact.presets.length > 0) && review.plan.updated.size > 0 && !review.plan.invalid &&
        !review.plan.deleted.size && !review.plan.moved.size && !review.plan.groups.size && <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={copy} onChange={(event) => {
            setCopy(event.target.checked);
            setPlan(event.target.checked ? ai.copyPlanScripts(review.plan) : review.plan);
          }} />将本次修改保存为独立副本，保留原关联引用
        </label>}
      <ol className="space-y-2">
        {plan.rows.map(({ action, target, detail, error, changes }, index) => <li className="space-y-1 rounded bg-panel-2 p-2" key={index}>
          <p className="break-all text-sm">{actions[action] ?? action} · {target} {detail}</p>
          {error && <p role="alert" className="break-all text-xs text-danger">{error}</p>}
          {changes?.map((change) => <ChangePreview key={change.field} {...change} />)}
        </li>)}
      </ol>
      {checking && <p role="status" className="text-sm text-muted">正在使用 Worker 执行审核样本…</p>}
      {testError && <p role="alert" className="text-sm text-danger">{testError}</p>}
      {!checking && !plan.invalid && <>
        {!tests.length && <p className="text-xs text-muted">本次未运行样本。可在创作面板启用「审核时测试工作台原文」。</p>}
        {tests.map((item, index) => <TestReview key={item.sample.id + index} item={item}
          repair={() => ai.repair(item)} checked={asTemplates.includes(item.sample.id)}
          select={() => setAsTemplates(asTemplates.includes(item.sample.id) ? asTemplates.filter((id) => id !== item.sample.id) : [...asTemplates, item.sample.id])} />)}
        {plan.tests.length > 0 && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={saveSamples}
          onChange={(event) => setSaveSamples(event.target.checked)} />把 AI 提议的样本存到这条正则</label>}
        {risks && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmRisk}
          onChange={(event) => setConfirmRisk(event.target.checked)} />我已核对共享影响、批量修改或样本失败</label>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        {!checking && !plan.invalid && <button className="btn" onClick={() => setTrial(trial + 1)}>重新运行审核样本</button>}
        <button className="btn" onClick={ai.closeReview}>继续修改</button>
        <button className="btn btn-primary" disabled={checking || plan.invalid || !!review.message || risks && !confirmRisk}
          onClick={() => ai.confirm(plan, saveSamples, tests.filter(({ proposed, sample }) => proposed && asTemplates.includes(sample.id)))}>确认应用</button>
      </div>
    </div>
  </WorldBookDialog>;
}
