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
  const onError = (reason: unknown) => setError("正则工作台保存失败：" + String(reason));

  useEffect(() => {
    let mounted = true;
    void loadWorkspace().then((work) => {
      if (!mounted) return;
      latest.current = readWorkbench(work.regexWorkbench);
      setState(latest.current);
      setTemplates(readTemplates(work.regexTemplates));
      setReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  function update(patch: Partial<RegexWorkbenchState>, _immediate = true) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setState(next);
    setError("");
    void updateWorkspace({ regexWorkbench: next }, onError);
  }

  function saveTemplates(next: RegexTextTemplate[], restored?: RegexWorkbenchState) {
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
