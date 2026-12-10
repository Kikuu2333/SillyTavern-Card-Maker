import type { ContextPart } from "../../ai/contextBudget";
import { CHARACTER_TEXT_FIELDS, type CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexResource, RegexTextTemplate } from "../../types/regex";
import type { WorkbenchReference } from "./RegexWorkbench";
import type { RegexAiTarget } from "./regexAiOperations";

export const regexAiRules = [
  "返回单个 JSON 对象，可用 JSON 围栏。格式 {summary: 用途及预期行为, operations: [...], samples: [...]}。",
  "只有正则库可被编辑。世界书、输出协议、角色卡、工作区文档和参考数据仅供读取。不得以名称、索引、外部脚本 ID 或假造 ID 定位资源。",
  "继续修改刚创建的资源时优先使用现有资料，缺少授权时不要新建重复项，也不得猜测未提供的正文。",
  "已有资源使用目录中的稳定工作区 ID。新资源 ID 由程序分配。使用可选 tempId 给本批刚创建的资源命名，之后以 {tempId: 名称} 引用。根目录为 null。",
  "操作依序执行。op 取 create_folder（name,parentId,tempId）、create_script（fields,folderId,tempId）、update_script（id,fields）、patch_text（id,field,before,after,可选 start）、move_script（id,folderId）、delete_script（id）、create_group（name,scriptIds,tempId）、set_group_members（id,scriptIds）、add_group_member 或 remove_group_member（id,scriptId）。",
  "create_script 的 fields 必填 scriptName, findRegex, replaceString, trimStrings, placement, disabled, markdownOnly, promptOnly, runOnEdit, substituteRegex, minDepth, maxDepth。查找可使用 /表达式/flags，替换支持 {{match}}、$0、$1、$<name>。trimStrings 是字面文本数组。",
  "placement 是数字数组，1 用户输入、2 AI 输出、3 斜杠命令、5 世界信息、6 推理。disabled/markdownOnly/promptOnly/runOnEdit 为布尔值。两个 only 可同时为真，各自执行在相应层。两个为假时运行于普通消息层。substituteRegex 为 0 保留、1 替换宏、2 替换并转义。深度为整数或 null。",
  "更新时仅包含用户要求改变的字段。局部修改用 patch_text。before 必须逐字引用唯一片段，若已提供选区，返回完全相同的 before 和对应 UTF-16 start。after 是片段的新值。禁止为改颜色、字体或类似局部修改而重发整个大型模板。",
  "可用 samples 提议正常、反向、边界、缺字段、多次匹配和多行用例。样本字段：scriptId、name、input、expected（字符串或 null）、可选 expectedMatches（非负整数）、expectedNamed（每个匹配一项的命名捕获映射数组）、options（stage: direct/message/display/prompt、placement、depth、isEdit、macros）。",
  "保留原有样本及期望结果。结果需要程序执行，不声称语法有效就一定正确。复杂美化可提供 HTML/CSS，预览环境禁止外来脚本和网络。",
].join("\n");

type Kind = "script" | "sample" | "group" | "template" | "card" | "field";
export interface RegexReferenceItem { key: string; label: string; kind: Kind; members?: string[]; category?: string; content(): unknown; }
const reference = (kind: Kind, ids: string[], label: string, content: () => unknown): RegexReferenceItem =>
  ({ key: JSON.stringify([kind, ...ids]), kind, label, content });

export function listRegexReferences(library: RegexLibrary, cards: readonly CharacterCard[], templates: RegexTextTemplate[]) {
  return [
    ...library.entries.flatMap((entry) => [
      reference("script", [entry.id], "正则 · " + entry.script.scriptName, () => ({
        id: entry.id, folderId: entry.folderId, script: entry.script,
      })),
      ...entry.samples.map((sample) => reference("sample", [entry.id, sample.id], "专属样本 · " + entry.script.scriptName + " / " + sample.name,
        () => ({ resourceId: entry.id, sample }))),
    ]),
    ...library.groups.map((group) => ({
      ...reference("group", [group.id], "正则组 · " + group.name, () => group),
      members: group.scriptIds.map((id) => JSON.stringify(["script", id])),
    })),
    ...templates.map((template) => ({ ...reference("template", [template.id], "公共模板 · " + template.name, () => template),
      category: template.category })),
    ...cards.flatMap((card) => [
      reference("card", [card.id], "角色卡 · " + card.name, () => ({
        id: card.id, ...Object.fromEntries(CHARACTER_TEXT_FIELDS.map((field) => [field, card[field]])),
        tags: card.tags, alternate_greetings: card.alternate_greetings,
      })),
      ...([...CHARACTER_TEXT_FIELDS, "tags", "alternate_greetings"] as const).map((field) =>
        reference("field", [card.id, field], "角色字段 · " + card.name + " / " + field,
          () => ({ cardId: card.id, field, value: card[field] }))),
    ]),
  ];
}

export function targetContext(library: RegexLibrary, target: RegexAiTarget, active: RegexResource | undefined, include: boolean): ContextPart[] {
  const inventory = JSON.stringify({
    folders: library.folders.map(({ id, name, parentId }) => ({ id, name, parentId })),
    scripts: library.entries.map(({ id, folderId, script }) => ({ id, folderId, name: script.scriptName })),
    groups: library.groups,
  });
  const selection = target.scope === "selection" ? target.selection : undefined;
  const current = active ? {
    id: active.id,
    fields: selection && !include ? undefined : {
      ...active.script,
      findRegex: target.scope === "configuration" || target.scope === "scriptName" || target.scope === "replaceString"
        ? undefined : active.script.findRegex,
      replaceString: include ? active.script.replaceString : undefined,
    },
    replacementLength: active.script.replaceString.length,
    protocolBindings: active.protocolBindings,
    selection,
  } : undefined;
  return [
    { category: "structure", text: "可编辑正则库目录（稳定 ID）\n" + inventory },
    { category: "target", text: "当前允许的修改范围及目标\n" + JSON.stringify({ scope: target.scope, current }) },
  ];
}

export function testReferencePart(value: WorkbenchReference, mode: "off" | "summary" | "full"): ContextPart[] {
  if (mode === "off") return [];
  const { step, name, input, output, options, expected, protocolReport } = value;
  const full = mode === "full";
  return [{ category: "precision", text: "实测结果（文本数据）\n" + JSON.stringify({
    name, options, protocolReport, input: full ? input : undefined, inputLength: input.length,
    output: full ? output ?? step?.result?.output : undefined, outputLength: (output ?? step?.result?.output)?.length,
    expected: full ? expected : undefined, expectedLength: expected?.length,
    source: step?.source, stage: step?.stage, configuration: step?.configuration, error: step?.error, skipped: step?.result?.skipped,
    matches: full ? step?.result?.matches : undefined, matchCount: step?.result?.matches.length,
    unresolvedMacros: step?.result?.unresolvedMacros,
  }) }];
}
