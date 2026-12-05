import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../storage/workspaceContext";
import { loadWorkspace, updateWorkspace } from "../storage/workspace";
import { importTextFile, exportTextFile } from "../utils/fileio";
import { chatStream, ContextSendCancelled } from "../ai/chat";
import { tryParseJson } from "../utils/json";

type CheckState =
  | { kind: "none" }
  | { kind: "ok"; keys: number }
  | { kind: "error"; message: string };

export default function JsonPage() {
  const { activeProfileId, apiProfiles } = useWorkspace();
  const [text, setText] = useState<string | null>(null); // null=加载中
  const [check, setCheck] = useState<CheckState>({ kind: "none" });
  const [explanation, setExplanation] = useState("");
  const [explaining, setExplaining] = useState(false);
  const [modifyInput, setModifyInput] = useState("");
  const [modifyOpen, setModifyOpen] = useState(false);
  const [modifying, setModifying] = useState(false);
  const [notice, setNotice] = useState("");
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<string[]>([]);
  const loadedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void loadWorkspace().then((ws) => {
      setText(typeof ws.jsonData === "string" ? ws.jsonData : "");
      loadedRef.current = true;
    });
  }, []);

  useEffect(() => {
    if (!loadedRef.current || text === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void updateWorkspace({ jsonData: text });
    }, 500);
    return () => window.clearTimeout(timerRef.current);
  }, [text]);

  const resolveModel = () => {
    // JSON 工具无独立聊天栏：模型回退到角色卡页的配置，再回退第一个可用
    const sel =
      activeProfileId("json") ||
      activeProfileId("character") ||
      (apiProfiles[0]?.models.length
        ? `${apiProfiles[0].id}::${apiProfiles[0].models[0]}`
        : "");
    const [pid, model] = sel.split("::");
    const profile = apiProfiles.find((p) => p.id === pid);
    return profile && model ? { profile, model } : null;
  };

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 3500);
  };

  const runCheck = () => {
    const parsed = tryParseJson(text ?? "");
    if (parsed === null || parsed === undefined) {
      // tryParseJson 失败返回 null；用原生 parse 拿错误信息
      try {
        JSON.parse((text ?? "").trim());
        setCheck({ kind: "ok", keys: 0 });
      } catch (e) {
        setCheck({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
      return;
    }
    setCheck({
      kind: "ok",
      keys:
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? Object.keys(parsed).length
          : Array.isArray(parsed)
            ? parsed.length
            : 0,
    });
  };

  const format = (compact = false) => {
    try {
      const obj = JSON.parse((text ?? "").trim());
      setText(JSON.stringify(obj, null, compact ? 0 : 2));
      setCheck({ kind: "ok", keys: 0 });
    } catch (e) {
      setCheck({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
      flash("JSON 无效，无法格式化");
    }
  };

  const openFile = async () => {
    const file = await importTextFile(["json"]);
    if (!file) return;
    setText(file.text);
    setCheck({ kind: "none" });
    setExplanation("");
  };

  const saveFile = async () => {
    await exportTextFile("data.json", text ?? "", ["json"]);
  };

  const pushUndo = () => {
    undoStackRef.current.push(text ?? "");
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  };

  const undo = () => {
    const prev = undoStackRef.current.pop();
    if (prev === undefined) return;
    setUndoDepth(undoStackRef.current.length);
    setText(prev);
  };

  const explain = async () => {
    if (!text?.trim()) return flash("当前没有 JSON 内容。");
    const sel = resolveModel();
    if (!sel) return flash("请先在左侧选择模型。");
    setExplaining(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let acc = "";
      await chatStream({
        profile: sel.profile,
        model: sel.model,
        system:
          "你是 SillyTavern JSON 配置分析助手。用户给你一段 JSON，请说明它是什么（角色卡/世界书/预设/Regex/其他）、主要结构和关键内容。无法识别就直说，不要硬猜。用中文，简洁清晰。",
        messages: [{ role: "user", content: [{ category: "other", text }] }],
        signal: controller.signal,
        onDelta: (d) => {
          acc += d;
          setExplanation(acc);
        },
      });
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      if (!(e instanceof ContextSendCancelled)) {
        setExplanation((prev) => aborted ? prev || "（已停止）" : String(e));
      }
    } finally {
      setExplaining(false);
      abortRef.current = null;
    }
  };

  const modify = async () => {
    if (!text?.trim() || !modifyInput.trim()) return;
    const sel = resolveModel();
    if (!sel) return flash("请先在左侧选择模型。");
    setModifying(true);
    try {
      const rawRes = await chatStream({
        profile: sel.profile,
        model: sel.model,
        system:
          "你是 JSON 编辑助手。用户给你当前 JSON 和修改要求，返回修改后的完整 JSON。只返回 JSON 本身，不要解释或 Markdown 代码块。保持未提及的内容原样。",
        messages: [
          { role: "user", content: [
            { category: "target", text: `当前 JSON：\n${text}` },
            { category: "input", text: `\n\n修改要求：${modifyInput.trim()}` },
          ] },
        ],
        onDelta: () => {},
      });
      const parsed = tryParseJson(rawRes.text);
      if (parsed === null) {
        flash("AI 返回的不是有效 JSON，未修改。");
        return;
      }
      pushUndo();
      setText(JSON.stringify(parsed, null, 2));
      setModifyInput("");
      setModifyOpen(false);
      setNotice("✓ 已应用 AI 修改（可点「撤销AI修改」回退）");
      window.setTimeout(() => setNotice(""), 3500);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    } finally {
      setModifying(false);
    }
  };

  if (text === null) return null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-panel px-4">
        <span className="text-sm font-semibold">JSON 工具</span>
        <button className="btn btn-ghost" disabled={undoDepth === 0} onClick={undo}>
          撤销AI修改{undoDepth > 0 ? `(${undoDepth})` : ""}
        </button>
        <div className="flex-1" />
        <button className="btn" onClick={() => void openFile()}>
          打开
        </button>
        <button className="btn" onClick={() => void saveFile()}>
          保存
        </button>
        <button className="btn" onClick={() => format(false)}>
          格式化
        </button>
        <button className="btn" onClick={() => format(true)}>
          压缩
        </button>
        <button className="btn" onClick={runCheck}>
          检查
        </button>
        <button
          className="btn"
          disabled={explaining}
          onClick={() => (explaining ? abortRef.current?.abort() : void explain())}
        >
          {explaining ? "停止" : "AI解释"}
        </button>
        <button
          className="btn btn-primary"
          onClick={() => setModifyOpen((v) => !v)}
        >
          AI修改
        </button>
      </div>

      {notice && (
        <div className="border-b border-border bg-accent/10 px-4 py-1.5 text-xs text-accent">
          {notice}
        </div>
      )}

      {check.kind === "error" && (
        <div className="border-b border-border bg-danger/10 px-4 py-1.5 text-xs text-danger">
          JSON 无效：{check.message}
        </div>
      )}
      {check.kind === "ok" && (
        <div className="border-b border-border bg-emerald-400/10 px-4 py-1.5 text-xs text-emerald-400">
          ✓ JSON 有效{check.keys ? `（${check.keys} 个顶层项）` : ""}
        </div>
      )}

      {modifyOpen && (
        <div className="space-y-2 border-b border-border bg-panel p-3">
          <textarea
            className="textarea resize-none"
            rows={2}
            value={modifyInput}
            onChange={(e) => setModifyInput(e.target.value)}
            placeholder="例如：把其中所有 max_tokens 改成 8192，其他不要动"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button
              className="btn btn-ghost"
              onClick={() => {
                setModifyOpen(false);
                setModifyInput("");
              }}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={modifying}
              onClick={() => void modify()}
            >
              {modifying ? "修改中…" : "执行修改"}
            </button>
          </div>
        </div>
      )}

      <textarea
        className="min-h-0 flex-1 resize-none bg-bg p-4 font-mono text-xs leading-relaxed text-text outline-none"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCheck({ kind: "none" });
        }}
        placeholder="打开一个 JSON 文件，或直接粘贴 JSON 内容…"
        spellCheck={false}
      />

      {explanation && (
        <div className="max-h-[35%] shrink-0 overflow-y-auto border-t border-border bg-panel p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-semibold text-muted">AI 解释</span>
            <button className="btn btn-ghost" onClick={() => setExplanation("")}>
              关闭
            </button>
          </div>
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text/90">
            {explanation}
          </div>
        </div>
      )}
    </div>
  );
}
