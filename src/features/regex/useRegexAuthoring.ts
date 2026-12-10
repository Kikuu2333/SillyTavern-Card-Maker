import { useMemo, useRef, useState } from "react";
import { getBasePrompt } from "../../ai/prompts";
import { useWorkspace } from "../../storage/workspaceContext";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexSample, RegexTestResult, RegexTextTemplate } from "../../types/regex";
import type { ChatPanelController } from "../character/characterContext";
import { useProtocols } from "../protocol/protocolContext";
import { cardRegexAssociations } from "./characterRegex";
import { listRegexReferences, regexAiRules, targetContext, testReferencePart } from "./regexAiContext";
import { copyPlanScripts, planRegexOperations, sampleResult, type RegexAiPlan, type RegexAiScope, type RegexAiSelection } from "./regexAiOperations";
import { useRegexLibrary } from "./regexContext";
import type { WorkbenchReference } from "./RegexWorkbench";
import { runRegexTest } from "./runRegexTest";
import type { useRegexWorkbench } from "./useRegexWorkbench";
import { newTemplate, parseTestMacros } from "./workbenchData";

export interface RegexAiReview { plan: RegexAiPlan; base: RegexLibrary; message?: string; }
export interface RegexReviewTest {
  resourceId: string;
  scriptName: string;
  sample: RegexSample;
  proposed: boolean;
  value?: RegexTestResult;
  error?: string;
}

export function useRegexAuthoring(work: ReturnType<typeof useRegexWorkbench>, cards: readonly CharacterCard[]) {
  const { library, updateLibrary } = useRegexLibrary();
  const { protocols } = useProtocols();
  const { customPrompts } = useWorkspace();
  const [review, setReview] = useState<RegexAiReview>();
  const [scope, setScope] = useState<RegexAiScope>("any");
  const [selection, setSelection] = useState<RegexAiSelection>();
  const [includeReplacement, setIncludeReplacement] = useState(false);
  const [manual, setManual] = useState<string[]>([]);
  const [referenceMode, setReferenceMode] = useState<"off" | "manual" | "full" | "custom">("manual");
  const [referenceLimit, setReferenceLimit] = useState(3000);
  const [resultReferences, setResultReferences] = useState<WorkbenchReference>();
  const [resultMode, setResultMode] = useState<"off" | "summary" | "full">("off");
  const [useCurrentInput, setUseCurrentInput] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [notice, setNotice] = useState("");
  const undo = useRef<{ before: RegexLibrary; after: RegexLibrary }[]>([]);
  const repeat = useRef<{ resourceId?: string; tempId?: string; sample: RegexSample } | undefined>(undefined);
  const active = library.entries.find(({ id }) => id === work.state.scriptId);
  const selected = selection?.resourceId === active?.id ? selection : undefined;
  const target = { id: active?.id ?? "", scope, selection: selected };
  const items = useMemo(() => [
    ...listRegexReferences(library, cards, work.templates),
    ...protocols.map((protocol) => ({ kind: "protocol" as const, key: JSON.stringify(["protocol", protocol.id]),
      label: "协议 · " + protocol.name, content: () => protocol, members: undefined })),
  ], [cards, library, work.templates, protocols]);
  const manualIds = new Set(manual);
  function referenceContext() {
    const checked = items.filter(({ key, kind }) => referenceMode === "full" ? kind !== "field" :
      referenceMode !== "off" && manualIds.has(key));
    const groupMembers = new Set(checked.flatMap(({ members }) => members ?? []));
    const checkedIds = new Set(checked.map(({ key }) => key));
    const chosen = [...checked, ...items.filter(({ key }) => !checkedIds.has(key) && groupMembers.has(key))];
    const wholeCards = new Set(chosen.filter(({ kind }) => kind === "card").map(({ key }) => JSON.parse(key)[1]));
    const activeKey = JSON.stringify(["script", active?.id]);
    const includeTarget = includeReplacement || referenceMode !== "custom" && chosen.some(({ key }) => key === activeKey);
    const refs = chosen.filter(({ key, kind }) =>
      (kind !== "field" || !wholeCards.has(JSON.parse(key)[1])) && !(key === activeKey && includeTarget));
    return [
      ...targetContext(library, target, active, includeTarget),
      ...refs.map(({ label, content }) => {
        const data = JSON.stringify(content());
        const body = referenceMode === "custom" && data.length > referenceLimit ? data.slice(0, referenceLimit) + "\n（自定义长度节选）" : data;
        return { category: "precision" as const, text: label + "（只读）\n" + body };
      }),
      ...(resultReferences ? testReferencePart(resultReferences, resultMode) : []),
      ...(repeat.current?.tempId && resultMode !== "off" ? [{
        category: "target" as const,
        text: "如要修复上一次未应用的新正则，请在 create_script 复用临时 ID " +
          JSON.stringify(repeat.current.tempId) + "，程序会用失败时保留的原样本与预期复测。",
      }] : []),
    ];
  }

  const controller: ChatPanelController = {
    phase: "design",
    systemFor: (mode) => [getBasePrompt(customPrompts, "regex"), mode === "chat" ? "" : regexAiRules].filter(Boolean).join("\n\n"),
    applyAiJson: (response) => {
      const plan = planRegexOperations(response, library, target);
      setReview({ plan, base: library });
      return plan.invalid
        ? { ok: false, message: "正则计划存在非法操作，请查看审核错误。" }
        : { ok: true, message: plan.description || "已准备正则操作和测试计划，等待确认。" };
    },
  };

  async function testPlan(plan: RegexAiPlan, signal: AbortSignal): Promise<RegexReviewTest[]> {
    const resources = new Map(plan.after.entries.map((entry) => [entry.id, entry]));
    const proposed = plan.tests.map((item) => ({ ...item, proposed: true }));
    const retry = repeat.current;
    const retryId = retry?.resourceId ?? (retry?.tempId ? plan.createdTemps.get(retry.tempId) : undefined);
    const cases = [
      ...[...plan.changed].flatMap((resourceId) => (resources.get(resourceId)?.samples ?? []).map((sample) => ({ resourceId, sample, proposed: false }))),
      ...(retry && retryId && resources.has(retryId) ? [{ resourceId: retryId, sample: retry.sample, proposed: false }] : []),
      ...proposed,
    ];
    if (useCurrentInput) {
      for (const resourceId of plan.changed) {
        cases.push({ resourceId, proposed: false, sample: {
          id: "current-workbench", name: "当前工作台原文", input: work.state.input, expected: null,
          options: { ...work.state.options, stage: work.state.stage, macros: parseTestMacros(work.state.macroText) },
        } });
      }
    }
    const results: RegexReviewTest[] = [];
    const tested = new Set<string>();
    for (const item of cases) {
      const resource = resources.get(item.resourceId);
      const key = JSON.stringify([item.resourceId, item.sample.id]);
      if (!resource || tested.has(key)) continue;
      tested.add(key);
      signal.throwIfAborted();
      const result = { ...item, scriptName: resource.script.scriptName };
      try {
        const value = await runRegexTest(resource.script, item.sample.input, item.sample.options, 1500, signal);
        results.push({ ...result, value });
      } catch (reason) {
        signal.throwIfAborted();
        results.push({ ...result, error: reason instanceof Error ? reason.message : String(reason) });
      }
    }
    return results;
  }

  function confirm(plan: RegexAiPlan, saveSamples: boolean, templateTests: RegexReviewTest[]) {
    if (!review || plan.invalid) return;
    const { base } = review;
    let applied = false;
    const after = updateLibrary((current) => {
      if (current !== base) return current;
      applied = true;
      if (!plan.rows.length && (!saveSamples || !plan.tests.length)) return current;
      const next = plan.after;
      return saveSamples ? {
        ...next, entries: next.entries.map((entry) => {
          const incoming = plan.tests.filter(({ resourceId }) => resourceId === entry.id).map(({ sample }) => sample);
          return incoming.length ? { ...entry, samples: [...entry.samples, ...incoming] } : entry;
        }),
      } : next;
    });
    if (!applied) {
      setReview({ ...review, message: "正则库在请求后发生了变化。请用最新数据重新生成计划。" });
      return;
    }
    if (after !== base) {
      undo.current.push({ before: base, after });
      if (undo.current.length > 20) undo.current.shift();
      setUndoDepth(undo.current.length);
    }
    if (templateTests.length) {
      const templates: RegexTextTemplate[] = templateTests.map(({ sample }) => ({
        ...newTemplate(sample.input, sample.options), name: sample.name, category: "AI 测试样本",
      }));
      work.saveTemplates([...work.templates, ...templates]);
    }
    repeat.current = undefined;
    setNotice("已确认本次正则操作。");
    setReview(undefined);
  }

  function undoLast() {
    const step = undo.current[undo.current.length - 1];
    if (!step) return;
    const current = updateLibrary((value) => {
      if (value !== step.after) return value;
      const beforeIds = new Set([...step.before.entries, ...step.before.groups].map(({ id }) => id));
      const newIds = new Set([...value.entries, ...value.groups].filter(({ id }) => !beforeIds.has(id)).map(({ id }) => id));
      if (cards.some((card) => cardRegexAssociations(card)?.some(({ id }) => newIds.has(id)))) return value;
      return step.before;
    });
    if (current !== step.before) {
      setNotice("正则库已继续编辑，或新资源已被角色卡引用。自动撤销已停止以保留后续更改。");
      return;
    }
    undo.current.pop();
    setUndoDepth(undo.current.length);
    setNotice("已撤销上一次 AI 正则库修改。");
  }

  function refer(value: WorkbenchReference) {
    setResultReferences(value);
    setResultMode("summary");
  }

  function repair(item: RegexReviewTest) {
    const resource = review?.plan.before.entries.find(({ id }) => id === item.resourceId);
    const tempId = review && [...review.plan.createdTemps].find(([, id]) => id === item.resourceId)?.[0];
    repeat.current = { resourceId: resource?.id, tempId, sample: item.sample };
    setResultReferences({
      name: item.scriptName + " / " + item.sample.name,
      input: item.sample.input, options: item.sample.options, expected: item.sample.expected ?? undefined, output: item.value?.output,
      step: {
        key: item.resourceId, name: item.scriptName,
        source: item.error ?? (item.value ? sampleResult(item.sample, item.value) : "尚未执行"),
        input: item.sample.input, stage: item.sample.options.stage, result: item.value, error: item.error,
      },
    });
    setResultMode("summary");
    setReview(undefined);
    setNotice("测试诊断已加入 AI 参考。可选完整结果，或继续要求 AI 修复后重新执行。");
  }

  return {
    controller, review, closeReview: () => setReview(undefined), confirm, testPlan, repair, copyPlanScripts,
    scope, setScope, selection: selected, setSelection, includeReplacement, setIncludeReplacement,
    items, manual, setManual, referenceMode, setReferenceMode, referenceLimit, setReferenceLimit, referenceContext,
    refer, resultReferences, resultMode, setResultMode, useCurrentInput, setUseCurrentInput,
    undoDepth, undoLast, notice, clearNotice: () => setNotice(""),
  };
}
