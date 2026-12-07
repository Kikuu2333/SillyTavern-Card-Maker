import { useEffect, useRef, useState } from "react";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import type { RegexTextTemplate, RegexWorkbenchState } from "../../types/regex";
import { readTemplates, readWorkbench } from "./workbenchData";

export function useRegexWorkbench() {
  const [state, setState] = useState(() => readWorkbench(undefined));
  const [templates, setTemplates] = useState<RegexTextTemplate[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(state);
  const pending = useRef<{ state: RegexWorkbenchState; timer: number } | null>(null);
  const onError = (reason: unknown) => setError("正则工作台保存失败：" + String(reason));

  function flush() {
    const draft = pending.current;
    if (!draft) return;
    window.clearTimeout(draft.timer);
    pending.current = null;
    void updateWorkspace({ regexWorkbench: draft.state }, onError);
  }

  useEffect(() => {
    let mounted = true;
    void loadWorkspace().then((work) => {
      if (!mounted) return;
      latest.current = readWorkbench(work.regexWorkbench);
      setState(latest.current);
      setTemplates(readTemplates(work.regexTemplates));
      setReady(true);
    });
    window.addEventListener("pagehide", flush);
    return () => {
      mounted = false;
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  function update(patch: Partial<RegexWorkbenchState>, immediate = true) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    if (pending.current) window.clearTimeout(pending.current.timer);
    setState(next);
    setError("");
    pending.current = { state: next, timer: immediate ? 0 : window.setTimeout(flush, 450) };
    if (immediate) flush();
  }

  function saveTemplates(next: RegexTextTemplate[], restored?: RegexWorkbenchState) {
    flush();
    setTemplates(next);
    setError("");
    if (restored) {
      latest.current = restored;
      setState(restored);
    }
    void updateWorkspace({ regexTemplates: next, ...(restored ? { regexWorkbench: restored } : {}) }, onError);
  }

  return { state, templates, ready, error, update, saveTemplates };
}
