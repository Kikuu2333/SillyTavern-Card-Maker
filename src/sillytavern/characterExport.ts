import type { CharacterCard } from "../types/character";
import type { WorldBook } from "../types/worldbook";
import { drawTextCover, writePngCard, type PngCardPayloads } from "../utils/pngcard";
import { buildCharacterCardJson, characterV2LossFields, V2_FALLBACK_NOTE, type CharacterCardVersion } from "./character";
import { packageCharacterBook, type EmbeddedBookMode } from "./characterBook";

export type CharacterExportFormat =
  { container: "json"; version: CharacterCardVersion } |
  { container: "png"; version: CharacterCardVersion | "dual" };

export function prepareCharacterExport(
  card: CharacterCard,
  books: readonly WorldBook[],
  mode: EmbeddedBookMode,
  format: CharacterExportFormat,
  editable?: WorldBook,
) {
  const source = [editable, ...books].find((candidate) =>
    candidate && candidate.id === card.embeddedWorldBookId && candidate.embeddedFromCardId === card.id);
  const { book, warnings, ...counts } = packageCharacterBook(card.extra.character_book, books, mode, source);
  const selectedBook = { value: book };
  const losses = characterV2LossFields(card);
  if (format.version !== "v3" && losses.length) warnings.push(
    "V2 客户端可能无法使用以下 V3 字段，原值保存在扩展中：" + losses.join("、") + "。",
  );
  if (book) warnings.push(
    "高级触发参数依赖客户端支持。华灯当前导入后会将内嵌条目设为关闭，可在客户端按需启用。",
  );
  // Both PNG chunks reference the same packaged book and are derived from the same card.
  const compatibilityCard = format.version === "dual" && !card.creator_notes.includes(V2_FALLBACK_NOTE)
    ? { ...card, creator_notes: [card.creator_notes, V2_FALLBACK_NOTE].filter(Boolean).join("\n\n") }
    : card;
  const v2 = format.version !== "v3" ? buildCharacterCardJson(compatibilityCard, "v2", selectedBook) : undefined;
  const v3 = format.version !== "v2" ? buildCharacterCardJson(card, "v3", selectedBook) : undefined;
  const json = JSON.stringify(v3 ?? v2, null, 2);
  const payloads: PngCardPayloads = {
    ...(v2 && { chara: JSON.stringify(v2) }),
    ...(v3 && { ccv3: JSON.stringify(v3) }),
  };
  return { ...counts, warnings, json, payloads, entryCount: book?.entries.length ?? 0 };
}

export async function renderCharacterPng(
  name: string,
  payloads: PngCardPayloads,
  cover?: { png: Uint8Array; original: boolean },
): Promise<Uint8Array> {
  return writePngCard(cover?.png ?? await drawTextCover(name), payloads, cover?.original ? "all" : undefined);
}
