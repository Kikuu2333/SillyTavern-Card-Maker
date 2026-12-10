import { useState } from "react";
import { extractJsonText } from "../../utils/json";
import { getBasePrompt } from "../../ai/prompts";
import type { ContextPart } from "../../ai/contextBudget";
import { useWorkspace } from "../../storage/workspaceContext";
import type { ChatPanelController } from "../character/characterContext";
import { listRegexReferences, testReferencePart } from "../regex/regexAiContext";
import type { WorkbenchReference } from "../regex/RegexWorkbench";
import type { useRegexWorkbench } from "../regex/useRegexWorkbench";
import { useProtocols } from "./protocolContext";
import { planProtocolOperations, resourceKey, sameProtocolWorkspace, type ProtocolPlan } from "./protocolPlan";

const rules = [
  '最终答复返回一个 JSON 对象，顶层只有 "summary" 和 "operations"。"operations" 是有序数组，每一项都是 JSON 对象且必须包含字符串字段 "op"，值为下列支持的操作名称。禁止使用 "type" 或 "action" 替代 "op"，也不要在操作对象顶层附带这两个字段。字段定义中的 "fields.type" 仍表示数据类型。',
  '只提出用户要求的改动，由用户逐模块审核后整批提交。既有资源使用参考中提供的稳定 ID 字符串，仅能修改标为可编辑的既有资源。新资源和字段的真实 ID 由编辑器分配。新增操作使用 "tempId": "本批名称" 注册；同一批后续操作用 {"tempId": "本批名称"} 引用，不能把临时名当作 ID 字符串。普通正则微调保持世界书正文。跨模块改名若需同步，核查协议、世界书规则、查找表达式和显示模板。',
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

export function useProtocolAuthoring(work: ReturnType<typeof useRegexWorkbench>) {
  const { value, live, apply, setNotice } = useProtocols();
  const { customPrompts } = useWorkspace();
  const [review, setReview] = useState<{ plan: ProtocolPlan; rawJson?: string }>();
  const [references, setReferences] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [result, setResult] = useState<WorkbenchReference>();
  const [resultMode, setResultMode] = useState<"off" | "summary" | "full">("off");

  const items = value ? [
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
  ] : [];

  const referenceContext = (): ContextPart[] => {
    const parts: ContextPart[] = items.filter(({ key }) => references.includes(key)).map((item) => ({
      category: "precision",
      text: (allowed.includes(item.key) ? "可编辑既有资源" : "仅供参考") + " · " + item.label + "\n" + JSON.stringify(item.content()),
    }));
    if (result) parts.push(...testReferencePart(result, resultMode));
    return parts;
  };

  const controller: ChatPanelController = {
    phase: "design",
    systemFor: (mode) => getBasePrompt(customPrompts, "protocol") + (mode === "chat" ? "" : "\n\n" + rules),
    applyAiJson: (response, _mode, raw) => {
      if (!value || !live.current || !sameProtocolWorkspace(value, live.current)) {
        return { ok: false, message: "请求期间工作区资源已变化，请重新生成计划。" };
      }
      const activeScope = new Set(items.filter(({ key }) => allowed.includes(key) && references.includes(key)).map(({ key }) => key));
      const plan = planProtocolOperations(response, value, activeScope);
      setNotice("");
      setReview({ plan, rawJson: plan.errors.length && raw !== undefined ? extractJsonText(raw) : undefined });
      return { ok: true, message: plan.errors.length ? "协同计划校验失败，请在审核窗口查看错误和模型最终 JSON。" :
        "协同计划涉及 " + plan.rows.length + " 个资源，请审核前后差异。" };
    },
  };

  return {
    controller, referenceContext, items, references, allowed, result, resultMode, setResultMode,
    toggleReference(key: string) {
      const selected = references.includes(key);
      setReferences(selected ? references.filter((item) => item !== key) : [...references, key]);
      if (selected) setAllowed(allowed.filter((item) => item !== key));
    },
    toggleAllowed(key: string) {
      if (!references.includes(key)) setReferences([...references, key]);
      setAllowed(allowed.includes(key) ? allowed.filter((item) => item !== key) : [...allowed, key]);
    },
    refer(item: WorkbenchReference) {
      setResult(item);
      setResultMode("summary");
    },
    review, closeReview() { setReview(undefined); setNotice("已取消计划。"); },
    propose(response: Record<string, unknown>) {
      if (live.current) {
        setNotice("");
        setReview({ plan: planProtocolOperations(response, live.current) });
      }
    },
    confirm() {
      if (review && apply(review.plan)) setReview(undefined);
    },
  };
}
