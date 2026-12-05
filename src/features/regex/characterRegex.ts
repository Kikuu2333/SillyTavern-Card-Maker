import { isRegexScript, normalizeRegexScript } from "../../sillytavern/regex";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexResource } from "../../types/regex";
import { asRecord } from "../../utils/json";
import { isEmbeddedResourceOf } from "../character/embeddedSource";
import { createRegexResource, orderedRegexResources } from "./regexData";

export const REGEX_EXTENSION = "regex_scripts";

export type RegexPackagingMode = "associated" | "keep" | "merge" | "replace" | "omit";
export interface RegexPackagingSelection {
  mode: RegexPackagingMode;
  ids: string[];
}

export interface PackagedRegex {
  value: unknown;
  rows: { key: string; name: string; original: boolean; disabled: boolean }[];
}

export function getEmbeddedRegex(card: CharacterCard | null | undefined): unknown[] {
  const value = card?.extensions[REGEX_EXTENSION];
  return Array.isArray(value) ? value : [];
}

export function hasEditableEmbeddedRegex(card: CharacterCard, library: RegexLibrary): boolean {
  return library.entries.some((resource) => resource.embeddedIndex !== undefined &&
    isEmbeddedResourceOf(resource, card.embeddedRegexSourceCardId ?? card.id, card.embeddedRegexIds?.[resource.embeddedIndex]));
}

export function prepareEditableCharacterRegex(card: CharacterCard, library: RegexLibrary) {
  const raw = getEmbeddedRegex(card);
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]));
  const restoredIds = new Map<string, string>();
  const newlyAttached: string[] = [];
  const ownerId = card.embeddedRegexSourceCardId ?? card.id;
  const created: RegexResource[] = [];
  const embeddedRegexIds = raw.map((item, embeddedIndex) => {
    if (!isRegexScript(item)) return null;
    const previous = card.embeddedRegexIds?.[embeddedIndex];
    const existing = previous ? byId.get(previous) : undefined;
    if (existing && existing.embeddedIndex === embeddedIndex && isEmbeddedResourceOf(existing, ownerId, previous)) {
      return existing.id;
    }
    const resource: RegexResource = {
      ...createRegexResource(normalizeRegexScript(item)), embeddedFromCardId: ownerId, embeddedIndex,
    };
    created.push(resource);
    if (previous) restoredIds.set(previous, resource.id);
    else newlyAttached.push(resource.id);
    return resource.id;
  });
  if (!created.length) return { card, library, count: 0 };

  // Retain explicit per-card ordering and reconnect missing sources in place.
  const ids = (card.regexIds ?? []).map((id) => restoredIds.get(id) ?? id);
  return {
    card: { ...card, embeddedRegexIds, regexIds: [...new Set([...newlyAttached, ...ids])] },
    library: { ...library, entries: [...library.entries, ...created] },
    count: created.length,
  };
}

export function defaultRegexPackaging(card: CharacterCard): RegexPackagingSelection {
  const mode = card.regexIds === undefined && card.extensions[REGEX_EXTENSION] !== undefined ? "keep" : "associated";
  return { mode, ids: card.regexIds ?? [] };
}

function rowsFor(items: { key: string; value: unknown; original: boolean }[]): PackagedRegex["rows"] {
  return items.map(({ key, value, original }) => {
    const script = asRecord(value);
    return {
      key, original,
      name: (typeof script.scriptName === "string" && script.scriptName) || "未命名脚本",
      disabled: script.disabled === true,
    };
  });
}

export function packageCharacterRegex(
  card: CharacterCard, library: RegexLibrary, selection = defaultRegexPackaging(card),
): PackagedRegex {
  const originals = getEmbeddedRegex(card).map((value, index) => ({ key: "original:" + index, value, original: true }));
  const originalValue = card.extensions[REGEX_EXTENSION];
  if (selection.mode === "keep") return { value: originalValue, rows: rowsFor(originals) };
  if (selection.mode === "omit") return { value: undefined, rows: [] };
  if (selection.mode === "associated" && !originals.length && !selection.ids.length) {
    return { value: originalValue, rows: [] };
  }

  const selected = new Map(orderedRegexResources(library, selection.ids).map((entry) => [entry.id, entry]));
  const sourceSlots = new Map<string, number>();
  card.embeddedRegexIds?.forEach((id, index) => {
    if (id && originals[index]) sourceSlots.set(id, index);
  });
  const includedSlots = new Set<number>();
  const result = [...new Set(selection.ids)].flatMap((id) => {
    const index = sourceSlots.get(id);
    const resource = selected.get(id);
    if (!resource) {
      if (selection.mode !== "associated" || index === undefined) return [];
      includedSlots.add(index);
      return [originals[index]];
    }
    if (index !== undefined && resource.embeddedIndex === index && isEmbeddedResourceOf(resource, card.embeddedRegexSourceCardId ?? card.id, id)) {
      includedSlots.add(index);
    }
    return [{ key: id, value: resource.script, original: false }];
  });

  if (selection.mode !== "replace") {
    const detached = new Set(sourceSlots.values());
    const pending: typeof originals = [];
    for (const [index, original] of originals.entries()) {
      if (includedSlots.has(index)) {
        const sourceId = card.embeddedRegexIds?.[index];
        const position = result.findIndex(({ key }) => key === sourceId || key === original.key);
        if (position >= 0) result.splice(position, 0, ...pending.splice(0));
      } else if (selection.mode === "merge" || !detached.has(index)) {
        pending.push(original);
      }
    }
    // Unrepresented originals with no later matching slot come before unrelated selections.
    const unrelated = result.findIndex(({ key, original }) => !original && !sourceSlots.has(key));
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
