import { extractCharacterBook, getEmbeddedBook, type EmbeddedBookMode } from "../../sillytavern/characterBook";
import type { Link } from "../../storage/workspace";
import type { CharacterCard } from "../../types/character";
import { isEmbeddedResourceOf } from "./embeddedSource";
import type { WorldBook } from "../../types/worldbook";

export interface BookPackagingSelection {
  mode: EmbeddedBookMode;
  ids: Set<string>;
}

export function findEditableCharacterBook(card: CharacterCard, books: readonly WorldBook[]) {
  return books.find((book) => isEmbeddedResourceOf(book, card.id, card.embeddedWorldBookId));
}

export function defaultBookPackaging(card: CharacterCard, books: readonly WorldBook[]): BookPackagingSelection {
  return { mode: findEditableCharacterBook(card, books) ? "edited" : "keep", ids: new Set() };
}

export function prepareEditableCharacterBook(card: CharacterCard, books: readonly WorldBook[]) {
  const existing = findEditableCharacterBook(card, books);
  if (existing || !getEmbeddedBook(card.extra.character_book)) return { card };
  const book = {
    ...extractCharacterBook(card.extra.character_book, (card.name.trim() || "未命名角色") + " · 世界书"),
    embeddedFromCardId: card.id,
  };
  return { card: { ...card, embeddedWorldBookId: book.id }, book };
}

function otherBookId({ a, b }: Link, cardId: string): string | undefined {
  if (a.kind === "character" && a.id === cardId && b.kind === "worldbook") return b.id;
  if (b.kind === "character" && b.id === cardId && a.kind === "worldbook") return a.id;
}

export function linkedBookIds(links: readonly Link[], cardId: string): Set<string> {
  const ids = new Set<string>();
  for (const link of links) {
    const id = otherBookId(link, cardId);
    if (id) ids.add(id);
  }
  return ids;
}

export function replaceCharacterBookLink(
  links: readonly Link[],
  cardId: string,
  previousBookId?: string,
  nextBookId?: string,
): Link[] {
  const next = previousBookId && previousBookId !== nextBookId
    ? links.filter((link) => otherBookId(link, cardId) !== previousBookId)
    : [...links];
  if (nextBookId && !linkedBookIds(next, cardId).has(nextBookId)) {
    next.push({ a: { kind: "character", id: cardId }, b: { kind: "worldbook", id: nextBookId } });
  }
  return next;
}

export function linkedBookPackaging(
  card: CharacterCard, books: readonly WorldBook[], linked: ReadonlySet<string>,
): BookPackagingSelection {
  const editable = findEditableCharacterBook(card, books);
  const ids = new Set(books.filter(({ id }) => linked.has(id) && id !== editable?.id).map(({ id }) => id));
  return { ids, mode: editable ? "edited" : ids.size > 0 ? "merge" : "keep" };
}
