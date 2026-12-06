import type { PackagedRegex } from "../regex/characterRegex";
import type { CharacterCard } from "../../types/character";
import type { WorldBook } from "../../types/worldbook";
import { prepareCharacterExport, renderCharacterPng, type CharacterExportFormat } from "../../sillytavern/characterExport";
import type { BatchFile } from "../../utils/batchExport";
import { loadImportedCover } from "./coverStorage";
import { findEditableCharacterBook, type BookPackagingSelection } from "./embeddedWorldBook";

export function characterBatchFiles(
  card: CharacterCard, books: readonly WorldBook[], packaging: BookPackagingSelection,
  formats: readonly CharacterExportFormat[], regex?: PackagedRegex,
): BatchFile[] {
  const editable = findEditableCharacterBook(card, books);
  const selected = books.filter(({ id }) => packaging.ids.has(id));
  return formats.map((format) => ({
    name: card.name,
    fallback: "character",
    extension: format.container === "json" ? "json" : "card.png",
    contents: async () => {
      const { json, payloads } = prepareCharacterExport(card, selected, packaging.mode, format, editable, regex);
      if (format.container === "json") return { data: json };

      if (card.coverId) {
        try {
          const original = await loadImportedCover(card.coverId);
          if (original) {
            const png = new Uint8Array(await original.arrayBuffer());
            return { data: await renderCharacterPng(card.name, payloads, { png, original: true }) };
          }
        } catch {
          // A missing or invalid original falls back to the existing text cover renderer.
        }
        return { data: await renderCharacterPng(card.name, payloads), note: "原封面不可用，已使用文字封面。" };
      }
      return { data: await renderCharacterPng(card.name, payloads) };
    },
  }));
}
