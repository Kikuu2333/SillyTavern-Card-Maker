import type { CharacterCard } from "../../types/character";
import type { OutputProtocol } from "../../types/protocol";
import type { RegexAssociation } from "../../types/regex";
import { cardRegexAssociations, packageCharacterRegex } from "../regex/characterRegex";
import type { PlanResource, ProtocolWorkspace } from "./protocolPlan";

const nameOfCard = (card: CharacterCard) => card.name.trim() || "未命名角色卡";
const hits = (values: readonly string[] | undefined, ids: Set<string>) => values?.some((id) => ids.has(id));
const refHits = (value: readonly RegexAssociation[] | undefined, scripts: Set<string>, groups: Set<string>) =>
  value?.some(({ kind, id }) => (kind === "script" ? scripts : groups).has(id));

export function impacts(workspace: ProtocolWorkspace, changed: readonly Pick<PlanResource, "kind" | "id" | "parentId">[]) {
  const protocolIds = new Set(changed.filter(({ kind }) => kind === "protocol").map(({ id }) => id));
  const bookIds = new Set(changed.flatMap(({ kind, id, parentId }) => kind === "book" ? [id] : kind === "entry" && parentId ? [parentId] : []));
  const scriptIds = new Set(changed.filter(({ kind }) => kind === "script").map(({ id }) => id));
  const groupIds = new Set(changed.filter(({ kind }) => kind === "group").map(({ id }) => id));
  const cardIds = new Set(changed.filter(({ kind }) => kind === "card").map(({ id }) => id));
  const entries = workspace.books.flatMap((book) => book.entries.filter(({ outputProtocolIds }) => hits(outputProtocolIds, protocolIds))
    .map(({ id, name }) => ({ id, bookId: book.id, name: (book.name || "未命名世界书") + " / " + (name || "未命名条目") })));
  for (const { bookId } of entries) bookIds.add(bookId);
  for (const script of workspace.library.entries) {
    if (script.protocolBindings?.some(({ protocolId }) => protocolIds.has(protocolId))) scriptIds.add(script.id);
  }
  const groups = workspace.library.groups.filter(({ id, outputProtocolIds, scriptIds: members }) =>
    groupIds.has(id) || hits(outputProtocolIds, protocolIds) || hits(members, scriptIds));
  for (const { id } of groups) groupIds.add(id);
  const cards = workspace.cards.filter((card) => {
    const rp = card.rpResources;
    return cardIds.has(card.id) || hits(rp?.protocolIds, protocolIds) || hits(rp?.worldBookIds, bookIds) ||
      refHits(rp?.regex, scriptIds, groupIds) || refHits(cardRegexAssociations(card), scriptIds, groupIds) ||
      Boolean(card.embeddedWorldBookId && bookIds.has(card.embeddedWorldBookId)) ||
      workspace.links.some(({ a, b }) =>
        a.kind === "character" && a.id === card.id && b.kind === "worldbook" && bookIds.has(b.id) ||
        b.kind === "character" && b.id === card.id && a.kind === "worldbook" && bookIds.has(a.id)) ||
      scriptIds.size > 0 && packageCharacterRegex(card, workspace.library).rows
        .some(({ resourceId }) => resourceId !== undefined && scriptIds.has(resourceId));
  });
  const presets = (workspace.presets ?? []).filter(({ regexAssociations }) => refHits(regexAssociations, scriptIds, groupIds));
  return { entries, groups, cards, presets,
    books: workspace.books.filter(({ id }) => bookIds.has(id)),
    scripts: workspace.library.entries.filter(({ id }) => scriptIds.has(id)) };
}

export function impactSummary(value: ReturnType<typeof impacts>) {
  return [
    value.entries.length ? "世界书条目 " + value.entries.map(({ name }) => name).join("、") :
      value.books.length ? "世界书 " + value.books.map(({ name }) => name || "未命名世界书").join("、") : "",
    value.scripts.length ? "正则 " + value.scripts.map(({ script }) => script.scriptName).join("、") : "",
    value.groups.length ? "正则组 " + value.groups.map(({ name }) => name).join("、") : "",
    value.presets.length ? "预设 " + value.presets.map(({ name }) => name || "未命名预设").join("、") : "",
    value.cards.length ? "角色卡 " + value.cards.map(nameOfCard).join("、") : "",
  ].filter(Boolean);
}

export function protocolContractChanged(a: OutputProtocol, b: OutputProtocol) {
  const contract = ({ blockTag, format, fields }: OutputProtocol) => ({
    blockTag, format, fields: fields.map(({ id, key, outputName, aliases, type, required, constraints }) =>
      ({ id, key, outputName, aliases, type, required, constraints })),
  });
  return JSON.stringify(contract(a)) !== JSON.stringify(contract(b));
}
