import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import type { RegexLibrary } from "../../types/regex";
import { normalizeRegexLibrary } from "./regexData";

type SaveMode = "immediate" | "debounce" | "together";

const emptyLibrary: RegexLibrary = { entries: [], folders: [], groups: [] };
const RegexContext = createContext<{
  library: RegexLibrary;
  ready: boolean;
  savedAt: Date | null;
  error: string;
  updateLibrary(updater: (library: RegexLibrary) => RegexLibrary, saveMode?: SaveMode): RegexLibrary;
} | null>(null);

export function RegexProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState(emptyLibrary);
  const [ready, setReady] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(library);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    void loadWorkspace().then((workspace) => {
      if (!mounted) return;
      latest.current = normalizeRegexLibrary(workspace.regexLibrary);
      setLibrary(latest.current);
      setReady(true);
    });
    return () => {
      mounted = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  function persist(next: RegexLibrary) {
    setError("");
    let failed = false;
    void updateWorkspace({ regexLibrary: next }, (reason) => {
      failed = true;
      setError("正则库保存失败：" + String(reason));
    }).then(() => { if (!failed) setSavedAt(new Date()); });
  }

  function updateLibrary(updater: (library: RegexLibrary) => RegexLibrary, saveMode: SaveMode = "immediate") {
    const next = updater(latest.current);
    if (latest.current === next) return next;
    window.clearTimeout(timer.current);
    latest.current = next;
    setLibrary(next);
    if (saveMode === "debounce") timer.current = window.setTimeout(() => persist(next), 350);
    if (saveMode === "immediate") persist(next);
    return next;
  }

  return <RegexContext.Provider value={{ library, ready, savedAt, error, updateLibrary }}>{children}</RegexContext.Provider>;
}

export function useRegexLibrary() {
  const context = useContext(RegexContext);
  if (!context) throw new Error("useRegexLibrary 必须在 RegexProvider 内使用");
  return context;
}
