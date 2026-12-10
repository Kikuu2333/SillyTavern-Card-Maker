import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getBasePrompt } from "../../ai/prompts";
import { useWorkspace } from "../../storage/workspaceContext";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexSample, RegexTestResult, RegexTextTemplate } from "../../types/regex";
import type { ChatPanelController } from "../character/characterContext";
import { usePresetCtx } from "../preset/presetContext";
import { emptyResourceScope, grantResources, type AuthorizedRetry } from "../chat/resourceScope";
import type { useChat } from "../chat/useChat";
import { genId } from "../../utils/id";
import { useProtocols } from "../protocol/protocolContext";
import { cardRegexAssociations } from "./characterRegex";
import { listRegexReferences, regexAiRules, targetContext, testReferencePart } from "./regexAiContext";
import { copyPlanScripts, planRegexOperations, sampleResult, type RegexAiPlan, type RegexAiScope, type RegexAiSelection } from "./regexAiOperations";
import { useRegexLibrary } from "./regexContext";
import type { WorkbenchReference } from "./RegexWorkbench";
import { runRegexTest } from "./runRegexTest";
import type { useRegexWorkbench } from "./useRegexWorkbench";
import { newTemplate, parseTestMacros } from "./workbenchData";

export interface RegexAiReview {
  plan: RegexAiPlan;
  base: RegexLibrary;
  response: Record<string, unknown>;
  sessionId: string | null;
  readable: ReadonlySet<string>;
  editable: ReadonlySet<string>;
  message?: string;
}
export interface RegexReviewTest {
  resourceId: string;
  scriptName: string;
  sample: RegexSample;
  proposed: boolean;
  value?: RegexTestResult;
  error?: string;
}

export function useRegexAuthoring(work: ReturnType<typeof useRegexWorkbench>, cards: readonly CharacterCard[], chat: ReturnType<typeof useChat>) {
  const { library, updateLibrary } = useRegexLibrary();
  const { protocols, value } = useProtocols();
  const { presets } = usePresetCtx();
  const { customPrompts } = useWorkspace();
  const [pendingReview, setReview] = useState<RegexAiReview>();
  const review = pendingReview?.sessionId === chat.activeSessionId ? pendingReview : undefined;
  const sessionScope = chat.resourceScope ?? emptyResourceScope;
  const [retry, setRetry] = useState<(AuthorizedRetry & { keys: string[] })>();
  const once = retry?.sessionId === chat.activeSessionId ? retry.keys : [];
  const editable = new Set([...sessionScope.editable, ...once]);
  const liveLibrary = useRef(library);
  useLayoutEffect(() => { liveLibrary.current = library; }, [library]);
  const [scope, setScope] = useState<RegexAiScope>("any");
  const [selection, setSelection] = useState<RegexAiSelection>();
  const [includeReplacement, setIncludeReplacement] = useState(false);
  const manual = sessionScope.references;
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
  useEffect(() => {
    if (value && work.ready && chat.sessions !== null) chat.pruneResourceScopes(new Set(items.map(({ key }) => key)));
  }, [items, work.ready, Boolean(value), chat.sessions !== null]);
  const manualIds = new Set([...manual, ...once]);
  const checked = items.filter(({ key, kind }) => once.includes(key) ||
    (referenceMode === "full" ? kind !== "field" : referenceMode !== "off" && manualIds.has(key)));
  const groupMembers = new Set(checked.flatMap(({ members }) => members ?? []));
  const checkedIds = new Set(checked.map(({ key }) => key));
  const chosen = [...checked, ...items.filter(({ key }) => !checkedIds.has(key) && groupMembers.has(key))];
  const wholeCards = new Set(chosen.filter(({ kind }) => kind === "card").map(({ key }) => JSON.parse(key)[1]));
  const activeKey = JSON.stringify(["script", active?.id]);
  const includeTarget = includeReplacement || (referenceMode !== "custom" || once.includes(activeKey)) && chosen.some(({ key }) => key === activeKey);
  const refs = chosen.filter(({ key, kind }) =>
    (kind !== "field" || !wholeCards.has(JSON.parse(key)[1])) && !(key === activeKey && includeTarget));
  const readable = new Set(refs.filter(({ key }) => referenceMode !== "custom" || once.includes(key)).map(({ key }) => key));
  if (includeTarget) readable.add(activeKey);

  function referenceContext() {
    return [
      ...targetContext(library, target, target.scope !== "any" || includeTarget ? active : undefined, includeTarget),
      { category: "target" as const, text: "\n本会话已明确授权编辑的资源\n" + JSON.stringify([...editable].map((key) => JSON.parse(key))) },
      ...refs.map(({ key, label, content }) => {
        const data = JSON.stringify(content());
        const body = referenceMode === "custom" && !once.includes(key) && data.length > referenceLimit ? data.slice(0, referenceLimit) + "\n（自定义长度节选）" : data;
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
    applyAiJson: (response, _mode, _raw, sessionId) => {
      if (liveLibrary.current !== library) return { ok: false, message: "请求期间正则资源已变化，请重新生成计划。" };
      const plan = planRegexOperations(response, library, target, editable, readable);
      setReview({ plan, base: library, response, sessionId: sessionId ?? chat.activeSessionId, readable, editable });
      if (plan.authorization?.length) return { ok: true, message: "正则计划需要你确认额外的编辑授权。" };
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
    if (!review || plan.invalid || plan.authorization?.length) return;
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
      const previous = new Set([...base.entries, ...base.groups].map(({ id }) => id));
      const created = [...after.entries.filter(({ id }) => !previous.has(id)).map(({ id }) => JSON.stringify(["script", id])),
        ...after.groups.filter(({ id }) => !previous.has(id)).map(({ id }) => JSON.stringify(["group", id]))];
      if (sessionScope.autoInclude && review.sessionId && created.length) {
        chat.setResourceScope(review.sessionId, (current) => grantResources(current, created, true, true));
      }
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
      if (cards.some((card) => cardRegexAssociations(card)?.some(({ id }) => newIds.has(id))) ||
        presets?.some((preset) => preset.regexAssociations?.some(({ id }) => newIds.has(id)))) return value;
      return step.before;
    });
    if (current !== step.before) {
      setNotice("正则库已继续编辑，或新资源已被角色卡或预设引用。自动撤销已停止以保留后续更改。");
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

  const requests = review?.plan.authorization?.map(({ key, operations }) => ({
    key, operations, label: items.find((item) => item.key === key)?.label ?? "已有资源",
    needsRead: !review.readable.has(key),
  })) ?? [];
  function authorize(persist: boolean, read: boolean) {
    if (!review?.sessionId || !requests.length) return;
    if (liveLibrary.current !== review.base) {
      setReview(undefined);
      setNotice("授权前正则资源已变化，请重新生成计划。");
      return;
    }
    const needsRead = requests.some((item) => item.needsRead);
    if (needsRead && !read) return;
    const keys = requests.map(({ key }) => key);
    const plan = planRegexOperations(review.response, review.base, target, new Set([...review.editable, ...keys]),
      new Set([...review.readable, ...(read ? keys : [])]));
    if (plan.invalid || plan.authorization?.length) { setReview({ ...review, plan }); return; }
    if (persist) {
      chat.setResourceScope(review.sessionId, (scope) => grantResources(scope, keys, needsRead, true));
      if (needsRead && (referenceMode === "off" || referenceMode === "custom")) setReferenceMode("manual");
    }
    if (needsRead) {
      setReview(undefined);
      setRetry({ sessionId: review.sessionId, token: genId(), keys,
        instruction: "请重新生成上一条正则创作计划。用户已允许读取新增参考，请按最新正文保留关联和顺序、只改指定内容。" });
    } else {
      setReview({ ...review, plan });
    }
  }

  return {
    controller, review, closeReview: () => setReview(undefined), confirm, testPlan, repair, copyPlanScripts,
    scope, setScope, selection: selected, setSelection, includeReplacement, setIncludeReplacement,
    items, manual, setManual: (references: string[]) =>
      chat.setResourceScope(chat.activeSessionId, (current) => ({ ...current, references })),
    editable, requests, authorize, retry, consumeRetry: (token: string) =>
      setRetry((current) => current?.token === token ? undefined : current),
    changeEditable: (keys: string[], on: boolean) => chat.setResourceScope(chat.activeSessionId, (current) => ({
      ...current, editable: on ? [...new Set([...current.editable, ...keys])] : current.editable.filter((key) => !keys.includes(key)),
    })),
    autoInclude: sessionScope.autoInclude, setAutoInclude: (autoInclude: boolean) =>
      chat.setResourceScope(chat.activeSessionId, (current) => ({ ...current, autoInclude })),
    referenceMode, setReferenceMode, referenceLimit, setReferenceLimit, referenceContext,
    refer, resultReferences, resultMode, setResultMode, useCurrentInput, setUseCurrentInput,
    undoDepth, undoLast, notice, clearNotice: () => setNotice(""),
  };
}
