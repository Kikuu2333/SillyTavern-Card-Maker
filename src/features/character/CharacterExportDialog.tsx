import { useEffect, useMemo, useState } from "react";
import type { CharacterCard } from "../../types/character";
import type { WorldBook } from "../../types/worldbook";
import { asRecord } from "../../utils/json";
import { exportBinaryFile, exportTextFile, pickLocalFile } from "../../utils/fileio";
import { convertCoverToPng, coverImageType, drawTextCover, isAnimatedWebp } from "../../utils/pngcard";
import { extractCharacterBook, getEmbeddedBook, type EmbeddedBookMode } from "../../sillytavern/characterBook";
import { prepareCharacterExport, renderCharacterPng, type CharacterExportFormat } from "../../sillytavern/characterExport";
import { loadImportedCover } from "./coverStorage";

type Cover = { png: Uint8Array; name: string; original: boolean; animatedWebp?: boolean };

export function CharacterExportDialog({ card, books, isLinked, onExtract, onClose }: {
  card: CharacterCard;
  books: WorldBook[];
  isLinked: (bookId: string) => boolean;
  onExtract: (book: WorldBook) => void;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<CharacterExportFormat>({ container: "json", version: "v2" });
  const [mode, setMode] = useState<EmbeddedBookMode>("keep");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [coverMode, setCoverMode] = useState<"original" | "custom" | "auto">(card.coverId ? "original" : "auto");
  const [original, setOriginal] = useState<Cover>();
  const [originalError, setOriginalError] = useState("");
  const [custom, setCustom] = useState<Cover>();
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [extracted, setExtracted] = useState(false);
  const originalBook = getEmbeddedBook(card.extra.character_book);
  const cover = coverMode === "original" ? original : coverMode === "custom" ? custom : undefined;

  const selected = useMemo(() => books.filter((book) => selection.has(book.id)), [books, selection]);
  const prepared = useMemo(() => {
    if (mode === "replace" && !selected.length) return undefined;
    return prepareCharacterExport(card, selected, mode, format);
  }, [card, selected, mode, format]);
  const shown = books.filter((book) => book.name.toLowerCase().includes(query.trim().toLowerCase()) ||
    (!book.name && "未命名世界书".includes(query.trim())));
  const linked = books.filter((book) => isLinked(book.id));
  const selectBooks = (ids: string[]) => {
    setSelection((previous) => new Set([...previous, ...ids]));
    if (originalBook && mode === "keep" && ids.length) setMode("merge");
  };
  const toggleBook = (id: string) => {
    if (!selection.has(id)) selectBooks([id]);
    else setSelection((previous) => new Set([...previous].filter((item) => item !== id)));
  };

  useEffect(() => {
    if (format.container !== "png" || !card.coverId || original || originalError) return;
    let current = true;
    void loadImportedCover(card.coverId).then(async (blob) => {
      if (!blob) throw new Error("找不到导入封面。可改用本地图片或文字封面。");
      const png = new Uint8Array(await blob.arrayBuffer());
      if (current) setOriginal({ png, name: "导入的原图", original: true });
    }).catch(() => {
      if (current) setOriginalError("无法读取导入封面。可改用本地图片或文字封面。");
    });
    return () => { current = false; };
  }, [format.container, card.coverId, original, originalError]);

  useEffect(() => {
    setPreview("");
    if (format.container !== "png" || (!cover && coverMode !== "auto")) return;
    let current = true;
    let url = "";
    void (cover ? Promise.resolve(cover.png) : drawTextCover(card.name)).then((png) => {
      if (!current) return;
      url = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
      setPreview(url);
    }).catch((err: unknown) => { if (current) setError(String(err)); });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cover, coverMode, format.container, card.name]);

  const pickCover = async () => {
    setBusy(true);
    setError("");
    try {
      const file = await pickLocalFile(["png", "jpg", "jpeg", "webp"]);
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const animatedWebp = coverImageType(bytes) === "webp" && isAnimatedWebp(bytes);
      setCustom({ png: await convertCoverToPng(bytes), name: file.name, original: false, animatedWebp });
      setCoverMode("custom");
    } catch (err) {
      setError("无法读取封面：" + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!prepared || (format.container === "png" && coverMode !== "auto" && !cover)) return;
    const missing = [
      [card.name, "角色名称"], [card.description, "描述"], [card.first_mes, "首条消息"],
    ].filter(([value]) => !value.trim()).map(([, label]) => label);
    if (missing.length && !window.confirm("以下关键字段仍为空：" + missing.join("、") + "。确定仍要导出吗？")) return;
    setBusy(true);
    setError("");
    try {
      const name = (card.name.trim() || "character").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
      const saved = format.container === "json"
        ? await exportTextFile(name + ".json", prepared.json, ["json"], true)
        : await exportBinaryFile(name + ".card.png", await renderCharacterPng(card.name, prepared.payloads, cover), true);
      if (saved) onClose();
    } catch (err) {
      setError("导出失败，请检查保存位置并选择新文件名。 " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  const needsAssets = Array.isArray(card.extra.assets) && card.extra.assets.some((asset) => {
    const { uri } = asRecord(asset);
    return typeof uri === "string" && /^(?:__asset:|embed(?:d?ed):\/\/)/.test(uri);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={() => { if (!busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="character-export-title"
        className="card flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 id="character-export-title" className="truncate text-sm font-semibold">导出角色卡 · {card.name || "未命名"}</h2>
          <button className="btn" disabled={busy} onClick={onClose}>关闭</button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="label">文件类型</span>
              <select className="input" autoFocus value={format.container} onChange={(event) => {
                const version = format.version === "dual" ? "v2" : format.version;
                setFormat(event.target.value === "png" ? { container: "png", version } : { container: "json", version });
              }}>
                <option value="json">JSON</option><option value="png">PNG</option>
              </select>
            </label>
            <label>
              <span className="label">角色卡版本</span>
              <select className="input" value={format.version} onChange={(event) => {
                const version = event.target.value as "v2" | "v3" | "dual";
                if (version === "dual") setFormat({ container: "png", version });
                else setFormat({ container: format.container, version });
              }}>
                <option value="v2">Character Card V2</option>
                <option value="v3">Character Card V3</option>
                {format.container === "png" && <option value="dual">V2/V3 双数据块</option>}
              </select>
            </label>
          </div>
          <p className="text-xs text-muted">
            {format.version === "v2" ? "V2 适用于只支持 chara 或 V2 的客户端。" :
              format.version === "dual" ? "同时写入 chara 和 ccv3。支持 V3 的 SillyTavern 优先读取 ccv3。" :
                "V3 保留 V3 字段。V3 PNG 需要客户端支持 ccv3。"}
          </p>
          {format.container === "png" && (
            <section className="grid grid-cols-[6rem_1fr] gap-3 rounded-md border border-border p-3">
              <div className="flex h-24 items-center justify-center rounded bg-panel-2">
                {preview ? <img className="max-h-full max-w-full object-contain" src={preview}
                  onError={() => setError("封面无法预览，请检查图片或更换。")} alt="PNG 封面预览" /> :
                  <span className="px-1 text-center text-xs text-muted">封面预览</span>}
              </div>
              <div className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">封面</h3>
                <p className="truncate text-xs text-muted">
                  {cover?.name ?? (coverMode === "auto" ? "自动生成文字封面" : originalError || "正在读取导入封面…")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button className="btn" disabled={busy} onClick={() => void pickCover()}>
                    {coverMode === "custom" ? "更换本地图片" : "选择本地图片"}
                  </button>
                  {card.coverId && coverMode !== "original" && <button className="btn" disabled={busy}
                    onClick={() => { setCoverMode("original"); setError(""); }}>使用导入原图</button>}
                  {coverMode !== "auto" && <button className="btn" disabled={busy} onClick={() => {
                    setCustom(undefined); setCoverMode("auto"); setError("");
                  }}>清除选择 · 文字封面</button>}
                </div>
                {cover?.animatedWebp && <p className="text-xs text-muted">动态图 WebP 将使用首帧。</p>}
              </div>
            </section>
          )}
          {originalBook && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-56 flex-1">
                <span className="label">原内嵌世界书（{originalBook.entries.length} 条）</span>
                <select className="input" value={mode} onChange={(event) => setMode(event.target.value as EmbeddedBookMode)}>
                  <option value="keep">只保留原内嵌世界书</option>
                  <option value="merge">合并原内嵌书和所选世界书</option>
                  <option value="replace">用所选世界书替换</option>
                </select>
              </label>
              <button className="btn" disabled={extracted || busy} onClick={() => {
                onExtract(extractCharacterBook(card.extra.character_book, (card.name || "未命名角色") + " · 世界书"));
                setExtracted(true);
              }}>{extracted ? "已提取副本" : "提取可编辑副本"}</button>
            </div>
          )}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">选择要内嵌的世界书</h3>
            <div className="flex flex-wrap items-center gap-2">
              <input className="input min-w-32 flex-1" value={query} onChange={(event) => setQuery(event.target.value)}
                aria-label="搜索世界书" placeholder="搜索书名" />
              <button className="btn" disabled={!linked.length} onClick={() => selectBooks(linked.map(({ id }) => id))}>选择已联动</button>
              <button className="btn" disabled={!shown.length} onClick={() => selectBooks(shown.map(({ id }) => id))}>
                {query.trim() ? "全选搜索结果" : "全选"}
              </button>
              <button className="btn" disabled={!selection.size} onClick={() => setSelection(new Set())}>清空选择</button>
            </div>
            <div className="max-h-40 space-y-1 overflow-auto rounded-md border border-border p-2">
              {shown.map((book) => (
                <label key={book.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-panel-2">
                  <input type="checkbox" checked={selection.has(book.id)} onChange={() => toggleBook(book.id)} />
                  <span className="min-w-0 flex-1 truncate">{book.name || "未命名世界书"}</span>
                  {isLinked(book.id) && <span className="text-xs text-accent">已联动</span>}
                  <span className="text-xs text-muted">{book.entries.length} 条</span>
                </label>
              ))}
              {!shown.length && <p className="px-2 py-1 text-xs text-muted">{books.length ? "没有匹配的世界书" : "工作区没有世界书"}</p>}
            </div>
          </section>
          {!prepared && <p className="text-sm text-danger">替换原内嵌世界书前，请选择至少一本世界书。</p>}
          {prepared && <p className="text-sm" aria-live="polite">
            原有 {prepared.originalCount} 条 · 已选 {prepared.selectedCount} 条 · 预计导出 {prepared.entryCount} 条
          </p>}
          {originalBook && selection.size > 0 && mode === "keep" && <p className="text-xs text-muted">当前只导出原内嵌书。可切换为合并或替换以加入所选条目。</p>}
          <ul className="space-y-1 text-xs leading-5 text-muted">
            {prepared?.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            {needsAssets && !(format.container === "png" && coverMode === "original") &&
              <li>角色卡包含内嵌资源引用。JSON、文字封面和自定义图片会保留引用，但不会复制原 PNG 的资源数据。</li>}
          </ul>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-border px-4 py-3">
          <button className="btn btn-primary" onClick={() => void handleExport()}
            disabled={!prepared || busy || (format.container === "png" && coverMode !== "auto" && !cover)}>
            {busy ? "处理中…" : "保存 " + format.container.toUpperCase()}
          </button>
        </footer>
      </div>
    </div>
  );
}
