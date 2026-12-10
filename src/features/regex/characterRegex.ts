import { isRegexScript, normalizeRegexScript } from "../../sillytavern/regex";
import type { CharacterCard } from "../../types/character";
import type { RegexAssociation, RegexLibrary, RegexResource } from "../../types/regex";
import { asRecord } from "../../utils/json";
import { createRegexResource } from "./regexData";

export const REGEX_EXTENSION = "regex_scripts";

export type RegexPackagingMode = "associated" | "keep" | "merge" | "replace" | "omit";
export interface RegexPackagingSelection {
  mode: RegexPackagingMode;
  associations: RegexAssociation[];
}

export interface PackagedRegex {
  value: unknown;
  rows: { key: string; name: string; original: boolean; disabled: boolean; resourceId?: string }[];
}

export function regexAssociationKey({ kind, id }: RegexAssociation): string {
  return kind + ":" + id;
}

export function normalizeRegexAssociations(
  associations: unknown, legacyIds?: unknown,
): RegexAssociation[] | undefined {
  const raw = Array.isArray(associations) ? associations :
    Array.isArray(legacyIds) ? legacyIds.map((id) => ({ kind: "script", id })) : undefined;
  if (!raw) return undefined;
  const seen = new Set<string>();
  const result: RegexAssociation[] = [];
  for (const item of raw) {
    const { kind, id, copied } = asRecord(item);
    if (typeof id !== "string" || !id || (kind !== "script" && kind !== "group")) continue;
    const ref: RegexAssociation = kind === "script" && copied === true ? { kind, id, copied } : { kind, id };
    const key = regexAssociationKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(ref);
  }
  return result;
}

export function cardRegexAssociations(card: CharacterCard): RegexAssociation[] | undefined {
  return card.regexAssociations ?? normalizeRegexAssociations(undefined, card.regexIds);
}

export function resolveRegexAssociations(library: RegexLibrary, associations: readonly RegexAssociation[]) {
  const groups = new Map(library.groups.map((group) => [group.id, group]));
  const entries = new Map(library.entries.map((entry) => [entry.id, entry]));
  const scripts = new Map<string, RegexResource | undefined>();
  for (const ref of associations) {
    if (ref.kind === "script") {
      // Retain missing direct IDs so packaging can fall back to their original embedded slots.
      if (!scripts.has(ref.id)) scripts.set(ref.id, entries.get(ref.id));
      continue;
    }
    const group = groups.get(ref.id);
    if (!group) continue;
    for (const id of group.scriptIds) {
      const entry = entries.get(id);
      if (entry && !scripts.has(id)) scripts.set(id, entry);
    }
  }
  return scripts;
}

export function cardsReferencingRegexGroups(cards: readonly CharacterCard[], groupIds: ReadonlySet<string>) {
  return cards.filter((card) => cardRegexAssociations(card)?.some((ref) => ref.kind === "group" && groupIds.has(ref.id)));
}

export function regexImpactCardNames(cards: readonly CharacterCard[]): string {
  return cards.map((card) => card.name.trim() || "未命名角色").join("、");
}

interface RegexOwner {
  id: string;
  extensions: Record<string, unknown>;
  embeddedRegexIds?: (string | null)[];
  regexAssociations?: RegexAssociation[];
}

type RegexSource = { id: string; field: "embeddedFromCardId" | "embeddedFromPresetId" };

function cardSource(card: CharacterCard): RegexSource {
  return { id: card.embeddedRegexSourceCardId ?? card.id, field: "embeddedFromCardId" };
}

function ownsRegex(source: RegexSource, resource: RegexResource, id: string | null | undefined, index: number) {
  return resource.id === id && resource[source.field] === source.id && resource.embeddedIndex === index;
}

export function getEmbeddedRegex(owner: Pick<RegexOwner, "extensions"> | null | undefined): unknown[] {
  const value = owner?.extensions[REGEX_EXTENSION];
  return Array.isArray(value) ? value : [];
}

export function hasEditableEmbeddedRegex(card: CharacterCard, library: RegexLibrary): boolean {
  return library.entries.some((resource) => resource.embeddedIndex !== undefined &&
    ownsRegex(cardSource(card), resource, card.embeddedRegexIds?.[resource.embeddedIndex], resource.embeddedIndex));
}

export function extractEmbeddedRegex(owner: RegexOwner, source: RegexSource, library: RegexLibrary) {
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]));
  const restoredIds = new Map<string, string>();
  const newlyAttached: RegexAssociation[] = [];
  const created: RegexResource[] = [];
  const embeddedRegexIds = getEmbeddedRegex(owner).map((item, embeddedIndex) => {
    if (!isRegexScript(item)) return null;
    const previous = owner.embeddedRegexIds?.[embeddedIndex];
    const existing = previous ? byId.get(previous) : undefined;
    if (existing && ownsRegex(source, existing, previous, embeddedIndex)) return existing.id;
    const resource: RegexResource = {
      ...createRegexResource(normalizeRegexScript(item)), [source.field]: source.id, embeddedIndex,
    };
    created.push(resource);
    if (previous) restoredIds.set(previous, resource.id);
    else newlyAttached.push({ kind: "script", id: resource.id });
    return resource.id;
  });
  const existing = (owner.regexAssociations ?? []).map((ref) => ref.kind === "script"
    ? { ...ref, id: restoredIds.get(ref.id) ?? ref.id }
    : ref);
  return {
    embeddedRegexIds,
    regexAssociations: normalizeRegexAssociations([...newlyAttached, ...existing]),
    library: created.length ? { ...library, entries: [...library.entries, ...created] } : library,
    count: created.length,
  };
}

export function prepareEditableCharacterRegex(card: CharacterCard, library: RegexLibrary) {
  const { embeddedRegexIds, regexAssociations, count, library: next } = extractEmbeddedRegex(
    { ...card, regexAssociations: cardRegexAssociations(card) }, cardSource(card), library,
  );
  return { card: count ? { ...card, embeddedRegexIds, regexAssociations, regexIds: undefined } : card, library: next, count };
}

export function defaultEmbeddedRegexPackaging(owner: RegexOwner): RegexPackagingSelection {
  const associations = owner.regexAssociations;
  const mode = associations === undefined && owner.extensions[REGEX_EXTENSION] !== undefined ? "keep" : "associated";
  return { mode, associations: associations ?? [] };
}

export function defaultRegexPackaging(card: CharacterCard): RegexPackagingSelection {
  return defaultEmbeddedRegexPackaging({ ...card, regexAssociations: cardRegexAssociations(card) });
}

type RegexExportItem = { key: string; value: unknown; original: boolean; resourceId?: string };

function rowsFor(items: RegexExportItem[]): PackagedRegex["rows"] {
  return items.map(({ key, value, original, resourceId }) => {
    const script = asRecord(value);
    return {
      key, original, resourceId,
      name: (typeof script.scriptName === "string" && script.scriptName) || "未命名脚本",
      disabled: script.disabled === true,
    };
  });
}

export function packageCharacterRegex(
  card: CharacterCard, library: RegexLibrary, selection = defaultRegexPackaging(card),
): PackagedRegex {
  return packageEmbeddedRegex({ ...card, regexAssociations: cardRegexAssociations(card) }, cardSource(card), library, selection);
}

export function packageEmbeddedRegex(
  owner: RegexOwner, source: RegexSource, library: RegexLibrary, selection = defaultEmbeddedRegexPackaging(owner),
  useLatestInMerge = false,
): PackagedRegex {
  const originals = getEmbeddedRegex(owner).map((value, index) => ({ key: "original:" + index, value, original: true }));
  const originalValue = owner.extensions[REGEX_EXTENSION];
  if (selection.mode === "keep") return { value: originalValue, rows: rowsFor(originals) };
  if (selection.mode === "omit") return { value: undefined, rows: [] };
  const scripts = resolveRegexAssociations(library, selection.associations);
  if (selection.mode === "associated" && !originals.length && !scripts.size) {
    return { value: originalValue, rows: [] };
  }

  const sourceSlots = new Map<string, number>();
  owner.embeddedRegexIds?.forEach((id, index) => {
    if (id && originals[index]) sourceSlots.set(id, index);
  });
  const includedSlots = new Set<number>();
  const result = [...scripts].flatMap<RegexExportItem>(([id, resource]) => {
    const index = sourceSlots.get(id);
    if (!resource) {
      if (selection.mode !== "associated" || index === undefined) return [];
      includedSlots.add(index);
      return [originals[index]];
    }
    if (index !== undefined && ownsRegex(source, resource, id, index)) {
      includedSlots.add(index);
    }
    return [{ key: "script:" + id, value: resource.script, original: false, resourceId: id }];
  });

  if (selection.mode !== "replace") {
    const detached = new Set(sourceSlots.values());
    const pending: RegexExportItem[] = [];
    const byId = new Map(useLatestInMerge && selection.mode === "merge" ? library.entries.map((item) => [item.id, item]) : []);
    for (const [index, original] of originals.entries()) {
      if (includedSlots.has(index)) {
        const sourceId = owner.embeddedRegexIds?.[index];
        const position = result.findIndex(({ key }) => key === "script:" + sourceId || key === original.key);
        if (position >= 0) result.splice(position, 0, ...pending.splice(0));
      } else if (selection.mode === "merge" || !detached.has(index)) {
        const id = owner.embeddedRegexIds?.[index];
        const resource = id ? byId.get(id) : undefined;
        pending.push(resource && ownsRegex(source, resource, id, index)
          ? { key: "script:" + resource.id, value: resource.script, original: false, resourceId: resource.id }
          : original);
      }
    }
    // Unrepresented originals with no later matching slot come before unrelated selections.
    const unrelated = result.findIndex(({ resourceId }) => resourceId !== undefined && !sourceSlots.has(resourceId));
    result.splice(unrelated < 0 ? result.length : unrelated, 0, ...pending);
  }

  const ids = new Set(result.filter(({ original }) => original).map(({ value }) => asRecord(value).id));
  const reserved = new Set(result.map(({ value }) => asRecord(value).id));
  const value = result.map(({ value: script, original }) => {
    const { id } = asRecord(script);
    if (original || typeof id !== "string" || !id) return script;
    if (!ids.has(id)) {
      ids.add(id);
      return script;
    }
    let index = 2;
    while (ids.has(id + "-" + index) || reserved.has(id + "-" + index)) index++;
    const deduplicated = id + "-" + index;
    ids.add(deduplicated);
    return { ...asRecord(script), id: deduplicated };
  });
  return { value: value.length || selection.mode === "replace" || originals.length ? value : originalValue, rows: rowsFor(result) };
}
