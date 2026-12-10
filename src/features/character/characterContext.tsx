import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useCharacterCards } from "./useCharacterCards";
import { CHARACTER_TEXT_FIELDS, type CharacterCard } from "../../types/character";
import { chatStream } from "../../ai/chat";
import {
  getBasePrompt,
  characterFieldModifyPrompt,
  characterGenerateRules,
  characterModifyRules,
} from "../../ai/prompts";
import { tryParseJsonObject } from "../../utils/json";
import { useWorkspace } from "../../storage/workspaceContext";
import { cardRegexAssociations } from "../regex/characterRegex";

/**
 * 角色卡域上下文：表单状态（useCharacterCards）+ AI 动作（生成/修改/字段修改/撤销）。
 * ChatPanel（左侧）与 CharacterPage（右侧）共享同一份状态。
 */

export type ApplyResult = { ok: true; message: string } | { ok: false; message: string };

export interface ChatPanelController {
  /** ready = 已有生成内容，普通聊天自动进入修改模式 */
  phase: "design" | "ready";
  systemFor(mode: "chat" | "generate" | "modify"): string;
  applyAiJson(obj: Record<string, unknown>, mode: "generate" | "modify", raw?: string, sessionId?: string): ApplyResult;
}

interface CharacterCtx {
  cards: CharacterCard[] | null;
  activeCard: CharacterCard | null;
  activeId: string | null;
  status: "designing" | "generated" | "modified";
  savedAt: Date | null;
  replaceCards(cards: CharacterCard[]): void;
  selectCard(id: string): void;
  updateActive(patch: Partial<CharacterCard>): void;
  addCard(): CharacterCard;
  removeActive(): void;
  duplicateCard(id: string): void;
  saveCard(card: CharacterCard): CharacterCard[];
  controller: ChatPanelController;
  modifyField(field: string, instruction: string): Promise<ApplyResult>;
  undoDepth: number;
  undoLastAi(): void;
  /** 恢复生成历史快照（写回原卡） */
  restoreSnapshot(data: unknown): void;
}

const Ctx = createContext<CharacterCtx | null>(null);

const KNOWN_FIELDS = new Set<string>([
  ...CHARACTER_TEXT_FIELDS,
  "tags",
  "alternate_greetings",
]);

/** 从 AI JSON 提取已知字段 patch；未知字段忽略并报告 */
function parsePatch(obj: Record<string, unknown>): {
  patch: Partial<CharacterCard>;
  unknownFields: string[];
} {
  const patch: Partial<CharacterCard> = {};
  const unknown: string[] = [];
  const target = patch as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (!KNOWN_FIELDS.has(key)) {
      unknown.push(key);
      continue;
    }
    if (key === "tags" || key === "alternate_greetings") {
      if (Array.isArray(value)) target[key] = value.map(String);
    } else if (typeof value === "string") {
      target[key] = value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      target[key] = String(value);
    }
  }
  return { patch, unknownFields: unknown };
}

export function CharacterProvider({ children }: { children: ReactNode }) {
  const { cards, activeCard, activeId, savedAt, selectCard, updateActive, setCards, addCard, removeActive, duplicateCard, saveCard } =
    useCharacterCards();
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<{ cardId: string; card: CharacterCard }[]>([]);
  const [lastGenerate, setLastGenerate] = useState<string | null>(null); // cardId
  const { activeProfileId, apiProfiles, customPrompts, pushSnapshot } = useWorkspace();

  const pushUndo = useCallback((card: CharacterCard) => {
    undoStackRef.current.push({ cardId: card.id, card: { ...card } });
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  }, []);

  const undoLastAi = useCallback(() => {
    const item = undoStackRef.current.pop();
    if (!item || !cards) return;
    setUndoDepth(undoStackRef.current.length);
    setCards(cards.map((c) => (c.id === item.cardId
      ? {
        ...item.card, embeddedWorldBookId: c.embeddedWorldBookId, rpResources: c.rpResources,
        regexAssociations: cardRegexAssociations(c), regexIds: undefined,
        embeddedRegexIds: c.embeddedRegexIds, embeddedRegexSourceCardId: c.embeddedRegexSourceCardId,
      }
      : c)));
  }, [cards, setCards]);

  // 用户手改立即从「已生成」降为「已修改」
  const updateActiveManual = useCallback(
    (patch: Partial<CharacterCard>) => {
      setLastGenerate(null);
      updateActive(patch);
    },
    [updateActive],
  );

  const status: CharacterCtx["status"] = !activeCard
    ? "designing"
    : lastGenerate === activeCard.id
      ? "generated"
      : activeCard.name.trim() || activeCard.description.trim()
        ? "modified"
        : "designing";

  const controller: ChatPanelController = useMemo(
    () => ({
      phase:
        activeCard && (activeCard.name.trim() || activeCard.description.trim())
          ? "ready"
          : "design",
      systemFor: (mode) => {
        const base = getBasePrompt(customPrompts, "character");
        if (mode === "generate") return `${base}\n\n${characterGenerateRules()}`;
        if (mode === "modify" && activeCard)
          return `${base}\n\n${characterModifyRules(activeCard)}`;
        return base;
      },
      applyAiJson: (obj, mode) => {
        if (!activeCard)
          return { ok: false, message: "没有可填入的角色卡，请先新建一张。" };
        const { patch, unknownFields } = parsePatch(obj);
        if (Object.keys(patch).length === 0)
          return {
            ok: false,
            message:
              "AI 返回中没有可识别的字段" +
              (unknownFields.length
                ? `（已忽略未知字段：${unknownFields.join("、")}）`
                : ""),
          };
        if (mode === "generate")
          pushSnapshot(
            "character",
            activeCard.id,
            `「${activeCard.name.trim() || "未命名"}」生成前`,
            { targetId: activeCard.id, card: activeCard },
            "auto",
          );
        pushUndo(activeCard);
        updateActive(patch);
        if (mode === "generate") setLastGenerate(activeCard.id);
        else setLastGenerate(null);
        const names = Object.keys(patch).join("、");
        return {
          ok: true,
          message:
            mode === "generate"
              ? `✓ 已生成角色卡并填入表单（更新字段：${names}）`
              : `✓ 已更新字段：${names}`,
        };
      },
    }),
    [activeCard, pushUndo, updateActive, customPrompts],
  );

  const modifyField = useCallback(
    async (field: string, instruction: string): Promise<ApplyResult> => {
      if (!activeCard) return { ok: false, message: "没有当前角色卡。" };
      if (!KNOWN_FIELDS.has(field))
        return { ok: false, message: `不支持的 AI 修改字段：${field}` };
      const sel = activeProfileId("character") ?? "";
      const [pid, model] = sel.split("::");
      const profile = apiProfiles.find((p) => p.id === pid);
      if (!profile || !model)
        return { ok: false, message: "请先在左侧选择模型。" };

      const record = activeCard as unknown as Record<string, unknown>;
      const current =
        field === "tags"
          ? activeCard.tags.join(", ")
          : field === "alternate_greetings"
            ? activeCard.alternate_greetings.join("\n\n")
            : typeof record[field] === "string"
              ? (record[field] as string)
              : "";
      const { system, user } = characterFieldModifyPrompt(
        activeCard,
        field,
        current,
        instruction,
      );

      try {
        const rawRes = await chatStream({
          profile,
          model,
          system,
          messages: [{ role: "user", content: user }],
          onDelta: () => {},
        });
        const obj = tryParseJsonObject(rawRes.text);
        if (!obj || !(field in obj))
          return { ok: false, message: "AI 返回的数据格式不正确，未修改。" };
        const { patch } = parsePatch({ [field]: obj[field] });
        if (!(field in (patch as Record<string, unknown>)))
          return { ok: false, message: "AI 返回的字段内容类型不正确，未修改。" };
        pushUndo(activeCard);
        updateActive(patch);
        setLastGenerate(null);
        return { ok: true, message: `✓ 已更新 ${field}` };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
    [activeCard, activeProfileId, apiProfiles, pushUndo, updateActive],
  );

  const restoreSnapshot = useCallback(
    (data: unknown) => {
      const d = data as { targetId?: string; card?: CharacterCard };
      const targetId = d?.targetId ?? "";
      const cardData = d?.card;
      if (!targetId || !cardData || !cards) return;
      setCards(cards.map((c) => (c.id === targetId
        ? { ...cardData, regexAssociations: cardRegexAssociations(cardData), regexIds: undefined }
        : c)));
      setLastGenerate(null);
    },
    [cards, setCards],
  );

  const value: CharacterCtx = {
    cards,
    activeCard,
    activeId,
    status,
    savedAt,
    replaceCards: setCards,
    selectCard,
    updateActive: updateActiveManual,
    addCard,
    removeActive,
    duplicateCard,
    saveCard: (card) => {
      const previous = cards?.find(({ id }) => id === card.id);
      if (previous && card.extra !== previous.extra) {
        undoStackRef.current = undoStackRef.current.filter(({ cardId }) => cardId !== card.id);
        setUndoDepth(undoStackRef.current.length);
      }
      setLastGenerate(null);
      return saveCard(card);
    },
    controller,
    modifyField,
    undoDepth,
    undoLastAi,
    restoreSnapshot,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCharacterCtx(): CharacterCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCharacterCtx 必须在 CharacterProvider 内使用");
  return ctx;
}
