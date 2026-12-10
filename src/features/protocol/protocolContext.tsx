import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { loadWorkspace, updateWorkspace, type Workspace } from "../../storage/workspace";
import { useWorkspace } from "../../storage/workspaceContext";
import type { OutputProtocol } from "../../types/protocol";
import { usePresetCtx } from "../preset/presetContext";
import { useCharacterCtx } from "../character/characterContext";
import { useRegexLibrary } from "../regex/regexContext";
import { useWorldBookCtx } from "../worldbook/worldbookContext";
import { protocolError, readProtocols } from "./protocolData";
import { planChanges, sameProtocolWorkspace, type ProtocolPlan, type ProtocolWorkspace } from "./protocolPlan";

function useProtocolState() {
  const [protocols, setProtocols] = useState<OutputProtocol[]>([]);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [undoDepth, setUndoDepth] = useState(0);
  const undo = useRef<ProtocolPlan[]>([]);
  const character = useCharacterCtx();
  const worldbook = useWorldBookCtx();
  const regex = useRegexLibrary();
  const { presets } = usePresetCtx();
  const { links } = useWorkspace();
  const value: ProtocolWorkspace | undefined = ready && character.cards && worldbook.books && regex.ready && presets
    ? { protocols, cards: character.cards, books: worldbook.books, library: regex.library, links, presets } : undefined;
  const live = useRef(value);
  useLayoutEffect(() => { live.current = value; });
  useEffect(() => {
    let active = true;
    void loadWorkspace().then((workspace) => {
      if (!active) return;
      setProtocols(readProtocols(workspace.outputProtocols));
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  function persist(patch: Partial<Workspace>, saved?: () => void) {
    setError("");
    let failed = false;
    void updateWorkspace(patch, (reason) => {
      failed = true;
      setError("工作区保存失败。当前整批修改仍留在内存中，可重试保存。 " + String(reason));
    }).then(() => { if (!failed) saved?.(); });
  }

  function adopt(before: ProtocolWorkspace, after: ProtocolWorkspace, saved?: () => void) {
    const patch: Partial<Workspace> = {};
    if (before.protocols !== after.protocols) patch.outputProtocols = after.protocols;
    if (before.books !== after.books) {
      patch.worldbooks = after.books;
      patch.worldbook = undefined;
    }
    if (before.cards !== after.cards) {
      patch.characters = after.cards;
      patch.character = undefined;
    }
    if (before.library !== after.library) patch.regexLibrary = after.library;
    live.current = after;
    persist(patch, saved);
    if (patch.outputProtocols) setProtocols(patch.outputProtocols);
    if (patch.worldbooks) worldbook.replaceBooks(after.books);
    if (patch.characters) character.replaceCards(after.cards);
    if (patch.regexLibrary) regex.updateLibrary(() => after.library, "together");
  }

  function apply(plan: ProtocolPlan, undoable = true, saved?: () => void) {
    const current = live.current;
    if (!current || !sameProtocolWorkspace(current, plan.before)) {
      setNotice("计划所依据的资源或关系已变化。请重新生成计划。");
      return false;
    }
    if (plan.errors.length || plan.authorization?.length || !plan.rows.length) return false;
    adopt(current, plan.after, saved);
    if (undoable) {
      undo.current = [...undo.current.slice(-19), plan];
      setUndoDepth(undo.current.length);
    }
    setNotice(undoable ? "已提交整批修改。" : "");
    return true;
  }

  function undoLast() {
    const current = live.current;
    const plan = undo.current[undo.current.length - 1];
    if (!current || !plan) return;
    if (!sameProtocolWorkspace(current, plan.after)) {
      setNotice("资源或关系已继续编辑，撤销已停止。");
      return;
    }
    adopt(current, plan.before);
    undo.current.pop();
    setUndoDepth(undo.current.length);
    setNotice("已撤销上一批修改。");
  }

  function saveProtocol(draft: OutputProtocol, original?: OutputProtocol) {
    const current = live.current;
    if (!current) return "工作区尚未加载。";
    if (current.protocols.find(({ id }) => id === draft.id) !== original) return "此协议已变化，请重新打开后再保存。";
    const invalid = protocolError(draft);
    if (invalid) return invalid;
    const next = { ...draft, revision: original ? original.revision + 1 : 1, updatedAt: Date.now() };
    const after = { ...current, protocols: original
      ? current.protocols.map((item) => item.id === next.id ? next : item) : [...current.protocols, next] };
    apply({ before: current, after, summary: "", rows: planChanges(current, after), errors: [], destructive: false }, false);
  }

  function retrySave() {
    const current = live.current;
    if (current) persist({ outputProtocols: current.protocols, characters: current.cards, character: undefined,
      worldbooks: current.books, worldbook: undefined, regexLibrary: current.library });
  }

  return { value, protocols, live, notice, setNotice, error, retrySave, undoDepth, undoLast, apply, saveProtocol };
}

const Context = createContext<ReturnType<typeof useProtocolState> | undefined>(undefined);
export function ProtocolProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useProtocolState()}>{children}</Context.Provider>;
}
export function useProtocols() {
  const value = useContext(Context);
  if (!value) throw new Error("输出协议需要工作区上下文。");
  return value;
}
