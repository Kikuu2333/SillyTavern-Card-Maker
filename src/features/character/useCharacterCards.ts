import { useEffect, useMemo, useRef, useState } from "react";
import {
  emptyCharacterCard,
  type CharacterCard,
} from "../../types/character";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import { genId } from "../../utils/id";
import { stringIds } from "../protocol/protocolData";
import { asRecord } from "../../utils/json";
import { normalizeRegexAssociations } from "../regex/characterRegex";

export type CharacterStatus = "designing" | "modified";

/** 从 workspace 恢复时兜底，避免脏数据缺字段 */
function normalize(input: unknown): CharacterCard {
  const base = emptyCharacterCard();
  if (!input || typeof input !== "object") return base;
  const obj = input as Record<string, unknown>;
  const rp = asRecord(obj.rpResources);
  return {
    ...base,
    ...obj,
    id: typeof obj.id === "string" && obj.id ? obj.id : genId(),
    embeddedWorldBookId: typeof obj.embeddedWorldBookId === "string" ? obj.embeddedWorldBookId : undefined,
    embeddedRegexSourceCardId: typeof obj.embeddedRegexSourceCardId === "string" ? obj.embeddedRegexSourceCardId : undefined,
    regexAssociations: normalizeRegexAssociations(obj.regexAssociations, obj.regexIds),
    regexIds: undefined,
    rpResources: obj.rpResources === rp ? {
      protocolIds: stringIds(rp.protocolIds) ?? [], worldBookIds: stringIds(rp.worldBookIds) ?? [],
      regex: normalizeRegexAssociations(rp.regex) ?? [],
    } : undefined,
    embeddedRegexIds: Array.isArray(obj.embeddedRegexIds)
      ? obj.embeddedRegexIds.map((id) => typeof id === "string" && id ? id : null) : undefined,
    tags: Array.isArray(obj.tags) ? (obj.tags as unknown[]).map(String) : [],
    alternate_greetings: Array.isArray(obj.alternate_greetings)
      ? (obj.alternate_greetings as unknown[]).map(String)
      : [],
    extra:
      obj.extra && typeof obj.extra === "object" && !Array.isArray(obj.extra)
        ? (obj.extra as Record<string, unknown>)
        : {},
    extensions:
      obj.extensions && typeof obj.extensions === "object" && !Array.isArray(obj.extensions)
        ? (obj.extensions as Record<string, unknown>)
        : {},
  } as CharacterCard;
}

/**
 * 多角色卡工作区：列表 + 当前卡。
 * 新建 = 追加一张空白卡并切换，不会覆盖已有卡。
 */
export function useCharacterCards() {
  const [cards, setCards] = useState<CharacterCard[] | null>(null); // null=加载中
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const loadedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const ws = await loadWorkspace();
      const raw = (ws.characters as unknown[] | undefined) ?? [];
      // normalize 兜底 id；重复 id 重新生成，保证唯一
      const seen = new Set<string>();
      let list = raw.map((c) => {
        const card = normalize(c);
        while (seen.has(card.id)) card.id = genId();
        seen.add(card.id);
        return card;
      });
      // 旧版单卡数据迁移
      if (list.length === 0 && ws.character) list = [normalize(ws.character)];
      let active = ws.activeCharacterId ?? null;
      if (!list.find((c) => c.id === active)) active = list[0]?.id ?? null;
      setCards(list);
      setActiveId(active);
      loadedRef.current = true;
    })();
  }, []);

  // 自动保存：修改后 500ms debounce（需求四十八）
  useEffect(() => {
    if (!loadedRef.current || !cards) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void updateWorkspace({
        characters: cards,
        activeCharacterId: activeId ?? undefined,
      }).then(() => setSavedAt(new Date()));
    }, 500);
    return () => window.clearTimeout(timerRef.current);
  }, [cards, activeId]);

  // 兜底：activeId 指向不存在/已删除的卡时显示第一张，
  // 绝不因瞬时不同步掉进「还没有角色卡」空态
  const activeCard = useMemo(
    () => cards?.find((c) => c.id === activeId) ?? cards?.[0] ?? null,
    [cards, activeId],
  );

  const updateActive = (patch: Partial<CharacterCard>) =>
    setCards((prev) =>
      prev
        ? prev.map((c) => (c.id === activeCard?.id ? { ...c, ...patch } : c))
        : prev,
    );

  const addCard = () => {
    const card = emptyCharacterCard();
    const prev = cards ?? [];
    setCards([...prev, card]);
    setActiveId(card.id);
    return card;
  };

  const removeActive = () => {
    if (!cards) return;
    const next = cards.filter((c) => c.id !== activeCard?.id);
    setCards(next);
    setActiveId(next[0]?.id ?? null);
  };

  const duplicateCard = (id: string) => {
    if (!cards) return;
    const idx = cards.findIndex((c) => c.id === id);
    if (idx < 0) return;
    const original = cards[idx];
    // The copy can share the editable scripts, while provenance still belongs to the original card.
    const copy = {
      ...original, id: genId(), embeddedWorldBookId: undefined, name: original.name + " (副本)",
      embeddedRegexSourceCardId: original.embeddedRegexIds ? original.embeddedRegexSourceCardId ?? original.id : undefined,
    };
    setCards([...cards.slice(0, idx + 1), copy, ...cards.slice(idx + 1)]);
  };

  // 只接受真实存在的卡 id，拒绝下拉传来的文本等非法值
  const selectCard = (id: string) => {
    if (id && cards?.some((c) => c.id === id)) setActiveId(id);
  };

  const saveCard = (card: CharacterCard) => {
    const list = cards ?? [];
    const next = list.some(({ id }) => id === card.id)
      ? list.map((item) => item.id === card.id ? card : item)
      : [...list, card];
    setCards(next);
    setActiveId(card.id);
    return next;
  };

  const status: CharacterStatus =
    activeCard && (activeCard.name.trim() || activeCard.description.trim())
      ? "modified"
      : "designing";

  return {
    cards,
    activeCard,
    activeId,
    status,
    savedAt,
    selectCard,
    updateActive,
    setCards,
    addCard,
    removeActive,
    duplicateCard,
    saveCard,
  };
}
