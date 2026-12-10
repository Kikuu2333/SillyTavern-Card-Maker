import { useEffect, useMemo, useState } from "react";
import { extractJsonText } from "../../utils/json";
import { getBasePrompt } from "../../ai/prompts";
import type { ContextPart } from "../../ai/contextBudget";
import { useWorkspace } from "../../storage/workspaceContext";
import type { ChatPanelController } from "../character/characterContext";
import { listRegexReferences, testReferencePart } from "../regex/regexAiContext";
import type { WorkbenchReference } from "../regex/RegexWorkbench";
import type { useRegexWorkbench } from "../regex/useRegexWorkbench";
import { genId } from "../../utils/id";
import { emptyResourceScope, grantResources, type AuthorizedRetry } from "../chat/resourceScope";
import type { useChat } from "../chat/useChat";
import type { SimulationEvidence } from "../simulation/simulation";
import { useProtocols } from "./protocolContext";
import { planProtocolOperations, resourceKey, sameProtocolWorkspace, type ProtocolPlan } from "./protocolPlan";

const outputRules = [
  '最终答复返回一个 JSON 对象，顶层只有 "summary" 和 "operations"。"operations" 是有序数组，每一项都是 JSON 对象且必须包含字符串字段 "op"，值为下列支持的操作名称。禁止使用 "type" 或 "action" 替代 "op"，也不要在操作对象顶层附带这两个字段。字段定义中的 "fields.type" 仍表示数据类型。',
  '只提出用户要求的改动，由用户逐模块审核后整批提交。既有资源使用参考中提供的稳定 ID 字符串，已授权的既有资源可提出修改。目标真实、操作明确但尚无权限时，程序会请用户另行授权。新资源和字段的真实 ID 由编辑器分配。新增操作使用 "tempId": "本批名称" 注册；同一批后续操作用 {"tempId": "本批名称"} 引用，不能把临时名当作 ID 字符串。普通正则微调保持世界书正文。跨模块改名若需同步，核查协议、世界书规则、查找表达式和显示模板。',
  "继续修改上一批已创建的资料时，优先定位参考里的现有资源。缺少授权时可提出针对已知现有资源的合法操作或请求用户选取参考，禁止另建一份作为替代。没有看到正文时禁止猜测原文和锚点。优先局部增量编辑，保留原有 ID、关联及执行顺序，除非用户明确要求修改。",
  "模拟 RP 的原始回复和测试结果是诊断资料。局部修复优先修改原规则或原正则，不改变测试预期。",
].join("\n");

const creationExample = [
  '下面是完整的顶层 JSON 示例。示例角色卡 ID 只演示写法，实际使用允许编辑的真实角色卡 ID；本次未获授权时省略该项。',
  `{
  "summary": "新建状态协议、世界书规则和正则组，并关联已授权角色卡",
  "operations": [
    {"op": "create_protocol", "tempId": "status", "fields": {"name": "状态栏", "format": "tags", "blockTag": "status"}},
    {"op": "add_field", "id": {"tempId": "status"}, "fields": {"key": "rank", "outputName": "rank", "displayName": "等级", "type": "number", "example": "7"}},
    {"op": "create_book", "tempId": "book", "name": "状态规则"},
    {"op": "create_entry", "tempId": "entry", "bookId": {"tempId": "book"}, "folderId": null, "fields": {"name": "输出状态栏", "constant": true, "content": "在状态已知时追加独立的 <status> 区块，外层标签与 <rank>7</rank> 分行。等级以剧情已知信息为准。"}, "protocolIds": [{"tempId": "status"}]},
    {"op": "generate_regex", "tempId": "script", "protocolId": {"tempId": "status"}, "compatible": true, "fields": {"scriptName": "显示等级", "replaceString": "等级 $1"}},
    {"op": "create_group", "tempId": "group", "name": "状态显示组", "scriptIds": [{"tempId": "script"}], "protocolIds": [{"tempId": "status"}]},
    {"op": "card_rp", "id": "示例角色卡稳定ID", "protocolIds": [{"tempId": "status"}], "worldBookIds": [{"tempId": "book"}], "regex": [{"kind": "group", "id": {"tempId": "group"}}]}
  ]
}`,
].join("\n");

const operations = [
  "协议操作 create_protocol(tempId,fields)、update_protocol(id,fields)、delete_protocol(id)、add_field(id,fields)、update_field(id,fieldId,fields)、remove_field(id,fieldId)、order_fields(id,fieldIds)。id 引用协议。fields 对象协议属性 name、description、format（tags 或 labels）、blockTag（不含尖括号）。先创建协议，再逐项添加字段。",
  "字段字段名 key（英文字母、数字、下划线，首位非数字）、outputName（格式中的标准标签或行名）、displayName、aliases（字符串数组）、type（string/number/boolean）、required、constraints（allowEmpty、min、max、choices 字符串数组）、description、example（文本）。可选 valueSource（output/manual）、updateRule（replace/keep-on-empty）、initialValue（声明类型的值）。按添加顺序输出。不改变字段 ID。不同字段的输出名和别名不得重复。用别名保留旧名。世界书正文只规定新的标准输出名称。",
  "create_book(tempId,name)；create_entry(bookId,tempId,folderId,fields,protocolIds)；update_entry(bookId,id,fields)；patch_entry(bookId,id,before,after,start 可选)；append_entry(bookId,id,text)；delete_entry(bookId,id)；entry_protocols(bookId,id,protocolIds)。fields 支持 name,keys,secondaryKeys,enabled,constant,selective,order,position，新建时可写 content。保留原正文，以唯一逐字锚点 patch_entry 或追加明确要求的规则。结合协议写清触发条件、更新、未知信息和允许为空的规则。格式使用独立 <外层> 块，每字段一行，布尔为 true/false，值的特殊字符用 XML 实体。",
  "generate_regex：protocolId、compatible（默认 true，支持字段别名）、可选 fields（scriptName、replaceString 等标准字段，不含 findRegex）。新脚本可用 tempId、folderId；更新已有脚本用 id。程序编译严格的块级正则，并设置编号捕获到稳定字段 ID，默认显示层且只处理 AI 输出。编号按字段顺序，从 1 开始。replaceString 可用标准 $1 等捕获语法和静态 HTML/CSS。若选择手写，用 create_script(tempId,folderId,fields)、update_script(id,fields)、patch_text(id,field,before,after,start 可选)、delete_script(id)、script_protocols(id,bindings)。bindings 条目为 {protocolId,captures:[{fieldId,group}]}，group 为从 1 开始的编号或命名捕获字符串。新建手写脚本须提供完整 12 个标准字段。",
  "组操作 create_group(tempId,name,scriptIds,protocolIds)、set_group_members(id,scriptIds)、group_protocols(id,protocolIds)。角色卡 card_rp(id,protocolIds,worldBookIds,regex)，regex 项为 {kind:'script' 或 'group',id}。既有卡未提供的关联保持原样。此操作管理 RP 设计关联，不修改 AI 联动或导出封装。patch_card(id,field,before,after,start 可选) 只能修改手选角色卡或字段的指定文本。",
  "既有正则的局部美化改动用 patch_text。提供的 start 为 UTF-16 偏移。未提供 start 时锚点须唯一。静态美化沿用现有隔离预览，不写运行时脚本或变量宏。测试失败如实报告。",
].join("\n");

export const protocolKindNames = {
  protocol: "输出协议", book: "世界书", entry: "世界书条目", script: "正则", group: "正则组", card: "角色卡", field: "角色字段",
} as const;

export function useProtocolAuthoring(work: ReturnType<typeof useRegexWorkbench>, chat: ReturnType<typeof useChat>) {
  const { value, live, apply, setNotice } = useProtocols();
  const { customPrompts } = useWorkspace();
  const [pending, setReview] = useState<{
    plan: ProtocolPlan;
    rawJson?: string;
    response?: Record<string, unknown>;
    sessionId: string | null;
    readable: ReadonlySet<string>;
    editable: ReadonlySet<string>;
  }>();
  const review = pending?.sessionId === chat.activeSessionId ? pending : undefined;
  const scope = chat.resourceScope ?? emptyResourceScope;
  const [retry, setRetry] = useState<(AuthorizedRetry & { keys: string[] })>();
  const [resultRef, setResult] = useState<{ sessionId: string; value: WorkbenchReference }>();
  const result = resultRef?.sessionId === chat.activeSessionId ? resultRef.value : undefined;
  const [evidenceRef, setEvidence] = useState<{ sessionId: string; value: SimulationEvidence }>();
  const evidence = evidenceRef?.sessionId === chat.activeSessionId ? evidenceRef.value : undefined;
  const [applied, setApplied] = useState<{ sessionId: string; keys: string[] }>();
  const recentKeys = applied?.sessionId === chat.activeSessionId ? applied.keys : [];
  const [resultMode, setResultMode] = useState<"off" | "summary" | "full">("off");
  const oneTime = retry?.sessionId === chat.activeSessionId ? retry.keys : [];
  const references = useMemo(() => new Set([...scope.references, ...oneTime]), [scope.references, oneTime]);
  const allowed = useMemo(() => new Set([...scope.editable, ...oneTime]), [scope.editable, oneTime]);

  const items = useMemo(() => value ? [
    ...value.protocols.map((item) => ({ kind: "protocol" as const, key: resourceKey("protocol", item.id),
      label: "协议 · " + item.name, content: () => ({ ...item,
        bindings: value.library.entries.filter(({ protocolBindings }) => protocolBindings?.some(({ protocolId }) => protocolId === item.id))
          .map(({ id, script, protocolBindings }) => ({ id, name: script.scriptName,
            captures: protocolBindings?.find(({ protocolId }) => protocolId === item.id)?.captures })),
      }) })),
    ...value.books.flatMap((book) => [{
      kind: "book" as const, key: resourceKey("book", book.id), label: "世界书目录 · " + (book.name || "未命名"),
      content: () => ({ id: book.id, name: book.name, folders: book.folders, entries: book.entries.map(({ id, name, folderId, outputProtocolIds }) =>
        ({ id, name, folderId, outputProtocolIds })) }),
    }, ...book.entries.map((entry) => ({
      kind: "entry" as const, key: resourceKey("entry", book.id, entry.id),
      label: "条目 · " + (book.name || "未命名") + " / " + (entry.name || "未命名"),
      content: () => ({ bookId: book.id, ...entry }),
    }))]),
    ...listRegexReferences(value.library, value.cards, work.templates).map((item) => ({
      ...item,
      content: () => {
        const [, id] = JSON.parse(item.key) as string[];
        if (item.kind === "card") return { ...value.cards.find((card) => card.id === id), coverId: undefined,
          extra: undefined, extensions: undefined };
        if (item.kind === "script") return { ...value.library.entries.find((script) => script.id === id), samples: undefined };
        return item.content();
      },
    })),
  ] : [], [value?.protocols, value?.books, value?.library, value?.cards, work.templates]);

  const liveKeys = new Set(items.map(({ key }) => key));
  const appliedKeys = recentKeys.filter((key) => liveKeys.has(key));

  useEffect(() => {
    if (value && work.ready && chat.sessions !== null) chat.pruneResourceScopes(new Set(items.map(({ key }) => key)));
  }, [items, work.ready, chat.sessions !== null]);

  const referenceContext = (): ContextPart[] => {
    const parts: ContextPart[] = items.filter(({ key }) => references.has(key)).map((item) => ({
      category: "precision",
      text: "\n\n" + (allowed.has(item.key) ? "可编辑既有资源" : "仅供参考") + " · " + item.label + "\n" + JSON.stringify(item.content()),
    }));
    const inventory = items.filter(({ kind, key }) => !references.has(key) && kind !== "field" && kind !== "sample" && kind !== "template")
      .map(({ key, label }) => ({ key: JSON.parse(key), name: label, editable: allowed.has(key) }));
    if (inventory.length) parts.push({
      category: "structure",
      text: "\n\n工作区目录（仅名称与标识，未提供正文）\n" + JSON.stringify(inventory),
    });
    if (evidence) {
      const { user, raw, testedText, expectation, protocol, run } = evidence;
      parts.push({ category: "precision", text: "\n\n模拟 RP 诊断（仅供参考，修改仍需审核）\n【剧情消息】\n" + user +
        "\n【模型原始回复】\n" + raw + (testedText !== raw ? "\n【手动修改后的测试原文】\n" + testedText : "") +
        (expectation ? "\n【用户预期】\n" + expectation : "") +
        "\n【执行结果】\n" + JSON.stringify({
        protocol, ai: run.ai, replacement: run.player,
        steps: run.steps.map(({ stage, resourceId, name, error, result }) => ({
          stage, resourceId, name, error, skipped: result?.skipped, matches: result?.matches,
          unresolvedMacros: result?.unresolvedMacros,
        })),
      }) });
    }
    if (result) parts.push(...testReferencePart(result, resultMode));
    return parts;
  };

  const controller: ChatPanelController = {
    phase: "design",
    systemFor: (mode) => {
      const base = getBasePrompt(customPrompts, "protocol");
      if (mode === "chat") return base;
      const earlierPlan = references.size > 0 && chat.messages.some(({ role, content }) =>
        role === "assistant" && content.startsWith("协同计划涉及 "));
      const iterative = evidence || appliedKeys.length > 0 || retry?.sessionId === chat.activeSessionId || earlierPlan;
      const focus = evidence
        ? "本轮包含模拟 RP 的实测诊断。现有的世界书条目和正则已随参考提供。针对用户所说的失败，优先用 patch_text 或 patch_entry 修复原资源。保留原执行队列和测试预期。"
        : "本会话已有创作内容。用户要求继续修改时，先在当前参考里查找已创建的资源，再按实际 ID 作局部更新。只在用户明确要求新增时使用新建操作。";
      return [base, outputRules, operations, iterative ? focus : creationExample].join("\n\n");
    },
    applyAiJson: (response, _mode, raw, sessionId) => {
      if (!value || !live.current || !sameProtocolWorkspace(value, live.current)) {
        return { ok: false, message: "请求期间工作区资源已变化，请重新生成计划。" };
      }
      const plan = planProtocolOperations(response, value, allowed, true, references);
      setNotice("");
      setReview({ plan, response, sessionId: sessionId ?? chat.activeSessionId, readable: references, editable: allowed,
        rawJson: plan.errors.length && raw !== undefined ? extractJsonText(raw) : undefined });
      return { ok: true, message: plan.errors.length ? "协同计划校验失败，请在审核窗口查看错误和模型最终 JSON。" :
        plan.authorization?.length ? "协同计划需要你确认额外的编辑授权。" :
        "协同计划涉及 " + plan.rows.length + " 个资源，请审核前后差异。" };
    },
  };

  function changeScope(kind: "references" | "editable", keys: string[], add: boolean) {
    chat.setResourceScope(chat.activeSessionId, (current) => ({
      ...current, [kind]: add ? [...new Set([...current[kind], ...keys])] : current[kind].filter((key) => !keys.includes(key)),
    }));
  }

  const requests = review?.plan.authorization?.map(({ key, operations }) => {
    const [kind, id, subId] = JSON.parse(key) as [keyof typeof protocolKindNames, string, string?];
    return {
      key, operations, kind, id: kind === "entry" && subId ? subId : id,
      parentId: kind === "entry" ? id : undefined,
      label: items.find((item) => item.key === key)?.label ?? protocolKindNames[kind],
      needsRead: !review.readable.has(key) && !(kind === "field" && review.readable.has(resourceKey("card", id))),
    };
  }) ?? [];

  return {
    controller, referenceContext, items, references: [...references], allowed: [...allowed], result, resultMode, setResultMode,
    changeScope, evidence, clearEvidence: () => setEvidence(undefined), appliedKeys, autoInclude: scope.autoInclude, requests, retry,
    setAutoInclude(autoInclude: boolean) {
      chat.setResourceScope(chat.activeSessionId, (current) => ({ ...current, autoInclude }));
    },
    consumeRetry(token: string) { setRetry((current) => current?.token === token ? undefined : current); },
    authorize(persist: boolean, read: boolean) {
      if (!review?.response || !review.sessionId || !requests.length) return;
      const current = live.current;
      if (!current || !sameProtocolWorkspace(review.plan.before, current)) {
        setReview(undefined);
        setNotice("计划所依据的资源已变化，请重新生成。");
        return;
      }
      const needsRead = requests.some((item) => item.needsRead);
      if (needsRead && !read) return;
      const keys = requests.map(({ key }) => key);
      const next = planProtocolOperations(review.response, current, new Set([...review.editable, ...keys]), true,
        new Set([...review.readable, ...(read ? keys : [])]));
      if (next.errors.length || next.authorization?.length) {
        setReview({ ...review, plan: next });
        return;
      }
      if (persist) chat.setResourceScope(review.sessionId, (scope) => grantResources(scope, keys, needsRead, true));
      if (needsRead) {
        setReview(undefined);
        setRetry({ sessionId: review.sessionId, token: genId(), keys: persist ? [] : keys,
          instruction: "请重新生成上一个协同创作请求的完整计划。用户已允许读取新增参考，请按其最新正文定位并做局部修改，勿沿用未经核实的内容。" });
      } else {
        setReview({ ...review, plan: next });
      }
    },
    refer(item: WorkbenchReference) {
      const sessionId = chat.activeSessionId ?? chat.newSession();
      if (sessionId) setResult({ sessionId, value: item });
      setResultMode("summary");
    },
    referSimulation(value: SimulationEvidence) {
      const keys = [...value.references, ...value.queue.flatMap(({ kind, id }) => kind === "group" || kind === "script" ? [resourceKey(kind, id)] : []),
      ...value.run.steps.flatMap(({ resourceId }) => resourceId ? [resourceKey("script", resourceId)] : [])];
      if (chat.activeSessionId) {
        chat.setResourceScope(chat.activeSessionId, (current) => grantResources(current, keys, true, false));
        setEvidence({ sessionId: chat.activeSessionId, value });
      } else {
        const id = chat.setResourceScope(null, (current) => grantResources(current, keys, true, false));
        if (id) setEvidence({ sessionId: id, value });
      }
    },
    review, closeReview() { setReview(undefined); setNotice("已取消计划。"); },
    propose(response: Record<string, unknown>) {
      if (live.current) {
        setNotice("");
        setReview({ plan: planProtocolOperations(response, live.current), sessionId: chat.activeSessionId,
          readable: references, editable: allowed });
      }
    },
    confirm() {
      if (!review) return;
      const { plan, sessionId } = review;
      const keys = plan.createdKeys ?? [];
      const onSaved = () => {
        if (sessionId) setApplied({ sessionId, keys: plan.rows.flatMap(({ kind, id, parentId, deleted }) =>
          deleted ? [] : [kind === "entry" ? resourceKey(kind, parentId!, id) : resourceKey(kind, id)]) });
        if (!scope.autoInclude || !sessionId || !keys.length || !live.current) return;
        const liveKeys = new Set([
          ...live.current.protocols.map(({ id }) => resourceKey("protocol", id)),
          ...live.current.books.flatMap(({ id, entries }) =>
            [resourceKey("book", id), ...entries.map((entry) => resourceKey("entry", id, entry.id))]),
          ...live.current.library.entries.map(({ id }) => resourceKey("script", id)),
          ...live.current.library.groups.map(({ id }) => resourceKey("group", id)),
        ]);
        chat.setResourceScope(sessionId, (current) => grantResources(current, keys.filter((key) => liveKeys.has(key)), true, true));
      };
      if (apply(plan, true, onSaved)) setReview(undefined);
    },
  };
}
