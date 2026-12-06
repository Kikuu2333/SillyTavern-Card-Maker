import { useEffect, useId, useRef, useState } from "react";

export function RegexTextEditor({ label, value, onChange, rows, onSelection }: {
  label: string;
  value: string;
  onChange?(value: string): void;
  onSelection?(start: number, end: number): void;
  rows: number;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { if (searchOpen) searchField.current?.focus(); }, [searchOpen]);

  const find = () => {
    const editor = field.current;
    if (!editor || !query) return;
    let start = editor.value.indexOf(query, editor.selectionEnd);
    if (start < 0) start = editor.value.indexOf(query);
    setNotice(start < 0 ? "未找到。" : "匹配位置 " + start);
    if (start >= 0) {
      editor.focus();
      editor.setSelectionRange(start, start + query.length);
    }
  };

  const insert = (editor: HTMLTextAreaElement, text: string, start: number, end: number) => {
    editor.focus();
    editor.setSelectionRange(start, end);
    // insertText participates in the native textarea undo history on supporting WebViews.
    const inserted = text ? document.execCommand("insertText", false, text) : document.execCommand("delete");
    if (!inserted) editor.setRangeText(text, start, end, "end");
    onChange?.(editor.value);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1">
        <label className="label mr-auto" htmlFor={fieldId}>{label}</label>
        <button className="btn" onClick={() => {
          const editor = field.current;
          if (!editor) return;
          void (async () => {
            try {
              await navigator.clipboard.writeText(editor.value);
              setNotice("已复制。");
            } catch {
              editor.focus();
              editor.select();
              setNotice(document.execCommand("copy") ? "已复制。" : "内容已选中，可按 Ctrl+C 复制。");
            }
          })();
        }}>复制文本</button>
        <button className="btn" aria-expanded={searchOpen} onClick={() => setSearchOpen(!searchOpen)}>{onChange ? "查找替换" : "查找文本"}</button>
      </div>
      <textarea id={fieldId} ref={field} className="textarea font-mono" rows={rows}
        spellCheck={false} wrap="off" value={value} readOnly={!onChange}
        onChange={(event) => onChange?.(event.currentTarget.value)}
        onSelect={(event) => onSelection?.(event.currentTarget.selectionStart, event.currentTarget.selectionEnd)}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
            event.preventDefault();
            setSearchOpen(true);
          }
        }} />
      {searchOpen && (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={searchField} className="input max-w-56" aria-label={label + "查找"} placeholder="查找文字" value={query}
            onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") find(); }} />
          {onChange && <input className="input max-w-56" aria-label={label + "替换为"} placeholder="替换为" value={replacement}
            onChange={(event) => setReplacement(event.target.value)} />}
          <button className="btn" disabled={!query} onClick={find}>查找下一处</button>
          {onChange && <><button className="btn" disabled={!query} onClick={() => {
            const editor = field.current;
            if (!editor) return;
            const { selectionStart, selectionEnd } = editor;
            if (editor.value.slice(selectionStart, selectionEnd) !== query) find();
            else insert(editor, replacement, selectionStart, selectionEnd);
          }}>替换选中</button>
          <button className="btn" disabled={!query} onClick={() => {
            const editor = field.current;
            if (!editor) return;
            const parts = editor.value.split(query);
            if (parts.length > 1) insert(editor, parts.join(replacement), 0, editor.value.length);
            setNotice("已替换 " + (parts.length - 1) + " 处。");
          }}>替换全部</button></>}
        </div>
      )}
      {notice && <p role="status" className="text-xs text-muted">{notice}</p>}
    </div>
  );
}
