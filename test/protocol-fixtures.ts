import type { OutputProtocol } from "../src/types/protocol";
import { newOutputField, newProtocol } from "../src/features/protocol/protocolData";
import { emptyCharacterCard } from "../src/types/character";
import { newEntry, newWorldBook } from "../src/types/worldbook";
import { newRegexScript } from "../src/sillytavern/regex";

export const statusFields = [
  { key: "time", outputName: "时间", displayName: "时间", example: "742年4月12日" },
  { key: "location", outputName: "地点", displayName: "地点", example: "帝国旧都" },
  { key: "rank", outputName: "等级", displayName: "等级", type: "number" as const, example: "7", aliases: ["序列"], constraints: { min: 1, max: 10 } },
  { key: "status", outputName: "状态", displayName: "状态", example: "巡逻 & 待命" },
];
export const fixtureCard = { ...emptyCharacterCard(), id: "fixture-card", name: "档案员", description: "Selected biography" };
export const hiddenCard = { ...emptyCharacterCard(), id: "hidden-card", name: "未选角色", description: "UNSELECTED_SECRET_BIOGRAPHY" };
export const fixtureEntry = { ...newEntry("fixture-entry"), name: "轮次规则", content: "保留开场。\n按序列输出。\n保留结尾。" };
export const hiddenEntry = { ...newEntry("hidden-entry"), name: "未选条目", content: "UNSELECTED_SECRET_WORLD" };
export const fixtureBook = { ...newWorldBook(), id: "fixture-book", name: "档案世界", entries: [fixtureEntry, hiddenEntry] };
export const fixtureScript = { id: "fixture-script", folderId: null, samples: [], script: {
  ...newRegexScript(), id: "fixture-st-script", scriptName: "既有正则", findRegex: "/保留/g", replaceString: "显示", placement: [2],
} };

export function fixtureProtocol(format: OutputProtocol["format"] = "labels"): OutputProtocol {
  return { ...newProtocol(), id: "fixture-protocol", name: "档案状态", format, fields: statusFields.map((field) => ({
    ...newOutputField(), ...field, id: field.key + "-id",
  })) };
}

export function createStatusPlan() {
  const protocol = { tempId: "protocol" }, script = { tempId: "script" }, group = { tempId: "group" };
  return { summary: "创建档案系统", operations: [
    { op: "create_protocol", tempId: "protocol", fields: { name: "档案状态", format: "labels", blockTag: "status" } },
    ...statusFields.map((fields) => ({ op: "add_field", id: protocol, fields })),
    { op: "patch_entry", bookId: fixtureBook.id, id: fixtureEntry.id, before: "按序列输出。", after: "按等级输出；未知时不编造。" },
    { op: "entry_protocols", bookId: fixtureBook.id, id: fixtureEntry.id, protocolIds: [protocol] },
    { op: "generate_regex", tempId: "script", protocolId: protocol,
      fields: { scriptName: "档案美化", replaceString: '<div class="record">档案 $1 / $2 / 等级 $3 / $4</div>' } },
    { op: "create_group", tempId: "group", name: "档案组", scriptIds: [script], protocolIds: [protocol] },
    { op: "card_rp", id: fixtureCard.id, protocolIds: [protocol], worldBookIds: [fixtureBook.id], regex: [{ kind: "group", id: group }] },
  ] };
}
