import { CardRpAssociations } from "../features/protocol/ProtocolAssociations";
import { CardRegexAssociations } from "../features/regex/CardRegexAssociations";
import { cardRegexAssociations, getEmbeddedRegex, packageCharacterRegex, prepareEditableCharacterRegex } from "../features/regex/characterRegex";
import { useRegexLibrary } from "../features/regex/regexContext";
import { isRegexScript } from "../sillytavern/regex";
import type { RegexResource } from "../types/regex";
import { useState, type ReactNode } from "react";
import { useCharacterCtx } from "../features/character/characterContext";
import { useWorkspace } from "../storage/workspaceContext";
import { characterEmbeddedAssetPaths, parseCharacterCard } from "../sillytavern/character";
import { prepareCharacterExport } from "../sillytavern/characterExport";
import { pickLocalFile } from "../utils/fileio";
import { readPngCard, writePngCard } from "../utils/pngcard";
import { saveImportedCover } from "../features/character/coverStorage";
import { CharacterExportDialog } from "../features/character/CharacterExportDialog";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import LinkPanel from "../components/LinkPanel";
import { CharacterBatchExport } from "../features/character/CharacterBatchExport";
import { findEditableCharacterBook, linkedBookIds, prepareEditableCharacterBook, replaceCharacterBookLink } from "../features/character/embeddedWorldBook";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";
import { getEmbeddedBook } from "../sillytavern/characterBook";
import { worldBookToJsonText } from "../sillytavern/worldbook";
import { isCharacterCardEmpty, type CharacterCard } from "../types/character";

interface CardImport {
  card: CharacterCard;
  targetId?: string;
  png?: Uint8Array;
  notices: string[];
}

const STATUS_LABEL = {
  designing: "设计中",
  generated: "已生成",
  modified: "已修改",
} as const;

export default function CharacterPage({ onEditWorldBook, onEditRegex, onTestRegex }: {
  onEditWorldBook(id: string): void;
  onEditRegex(id: string): void;
  onTestRegex(id: string): void;
}) {
  const {
    cards,
    activeCard,
    activeId,
    status,
    savedAt,
    selectCard,
    updateActive,
    addCard,
    removeActive,
    duplicateCard,
    saveCard,
  } = useCharacterCtx();
  const { ready, links, pushSnapshot, saveLinks, removeLinksFor } = useWorkspace();
  const { books, appendBook } = useWorldBookCtx();
  const { library, ready: regexReady, updateLibrary } = useRegexLibrary();
  const [preview, setPreview] = useState<{ kind: "card" | "original" } | { kind: "worldbook"; id: string }>();
  const [batchOpen, setBatchOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<CardImport>();
  const [extractOnImport, setExtractOnImport] = useState(true);
  const [extractRegexOnImport, setExtractRegexOnImport] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [error, setError] = useState("");

  if (!cards) return null;
  const canImport = ready && regexReady && books !== null && !importing;
  const workingBooks = books ?? [];
  const cardLabel = (card: CharacterCard, i: number) => card.name.trim() || `未命名角色 ${i + 1}`;
  const original = getEmbeddedBook(activeCard?.extra.character_book);
  const editable = activeCard ? findEditableCharacterBook(activeCard, workingBooks) : undefined;
  const linked = activeCard ? linkedBookIds(links, activeCard.id) : new Set<string>();
  const associatedBooks = workingBooks.filter(({ id }) => linked.has(id) || id === editable?.id);
  const previewBook = preview?.kind === "worldbook" ? associatedBooks.find(({ id }) => id === preview.id) : undefined;
  const pendingBook = getEmbeddedBook(pendingImport?.card.extra.character_book);
  const pendingRegex = getEmbeddedRegex(pendingImport?.card);
  const importTarget = cards.find(({ id }) => id === pendingImport?.targetId);

  async function chooseImport() {
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const file = await pickLocalFile(["json", "png"]);
      if (!file) return;
      const notices: string[] = [];
      let card: CharacterCard;
      let png: Uint8Array | undefined;
      if (/\.png$/i.test(file.name)) {
        const image = new Uint8Array(await file.arrayBuffer());
        const { json, usedFallback } = readPngCard(image);
        card = parseCharacterCard(json);
        if (usedFallback) notices.push("PNG 的 ccv3 数据不可读，已使用 chara 数据。");
        try {
          png = writePngCard(image, {}, characterEmbeddedAssetPaths(card));
        } catch {
          notices.push("无法保留此 PNG 的封面，角色数据仍可导入。");
        }
      } else {
        card = parseCharacterCard(await file.text());
      }
      setExtractOnImport(true);
      setExtractRegexOnImport(true);
      setPendingImport({ card, png, notices, targetId: activeCard?.id });
    } catch (err) {
      setError("导入失败：" + (err instanceof Error ? err.message : String(err)));
    } finally {
      setImporting(false);
    }
  }

  const saveWithSource = (
    card: CharacterCard, extractBook: boolean, previousBookId?: string, extractRegex = false, copies: RegexResource[] = [],
  ) => {
    const next = extractBook ? prepareEditableCharacterBook(card, workingBooks) : { card };
    let savedCard = next.card;
    let regexCount = 0;
    const nextRegexLibrary = updateLibrary((current) => {
      const updated = copies.length ? { ...current, entries: [...current.entries, ...copies] } : current;
      if (!extractRegex) return updated;
      const extracted = prepareEditableCharacterRegex(savedCard, updated);
      savedCard = extracted.card;
      regexCount = extracted.count;
      return extracted.library;
    }, "together");
    const nextCards = saveCard(savedCard);
    if (next.book) appendBook(next.book, false);
    const nextLinks = extractBook || previousBookId
      ? replaceCharacterBookLink(links, card.id, previousBookId, savedCard.embeddedWorldBookId)
      : links;
    // Persist the card, extracted resources and worldbook links in the same workspace update.
    void saveLinks(nextLinks, {
      characters: nextCards, activeCharacterId: card.id,
      ...(next.book && { worldbooks: [...workingBooks, next.book], worldbook: undefined }),
      ...((copies.length || regexCount) && { regexLibrary: nextRegexLibrary }),
    }, (err) => setError("工作区写入失败：" + String(err)));
    return { book: next.book, regexCount };
  };

  const confirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    const card = { ...pendingImport.card, id: importTarget?.id ?? pendingImport.card.id };
    const notices = [...pendingImport.notices];
    try {
      if (pendingImport.png) {
        try {
          card.coverId = await saveImportedCover(pendingImport.png);
        } catch {
          notices.push("封面保存失败，重新导出时可另选封面。");
        }
      }
      const source = saveWithSource(card, extractOnImport, importTarget?.embeddedWorldBookId, extractRegexOnImport);
      if (source.book) notices.push("已提取并关联世界书「" + source.book.name + "」。");
      else if (pendingBook) notices.push("已保留原内嵌世界书，可在角色卡页面提取。");
      if (source.regexCount) notices.push("已提取并关联 " + source.regexCount + " 条正则。");
      else if (pendingRegex.length) notices.push("已保留原内嵌正则。");
      setNotice(notices.join(" "));
      setPendingImport(undefined);
    } catch (err) {
      setError("导入失败：" + (err instanceof Error ? err.message : String(err)));
    } finally {
      setImporting(false);
    }
  };

  const importDialog = pendingImport && (
    <WorldBookDialog title={"导入角色卡 · " + (pendingImport.card.name || "未命名")} close={() => {
      if (!importing) setPendingImport(undefined);
    }}>
      <div className="space-y-3 text-sm">
        {importTarget && (!isCharacterCardEmpty(importTarget) || importTarget.coverId || Object.keys(importTarget.extra).length > 0) &&
          <p>将替换角色卡「{importTarget.name || "未命名"}」的内容。工作区已有世界书和正则资源会继续保留。</p>}
        {pendingBook && <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" className="mt-1" checked={extractOnImport} disabled={importing}
            onChange={(event) => setExtractOnImport(event.target.checked)} />
          <span>提取并关联「{typeof pendingBook.name === "string" && pendingBook.name || "未命名世界书"}」
            （{pendingBook.entries.length} 条）为可编辑世界书。取消勾选时仅保留原内嵌数据。</span>
        </label>}
        {pendingRegex.some(isRegexScript) && <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" className="mt-1" checked={extractRegexOnImport} disabled={importing}
            onChange={(event) => setExtractRegexOnImport(event.target.checked)} />
          <span>提取并关联 {pendingRegex.filter(isRegexScript).length} 条内嵌正则。取消勾选时仅保留原内嵌数据。</span>
        </label>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn" disabled={importing} onClick={() => setPendingImport(undefined)}>取消</button>
          <button className="btn btn-primary" disabled={importing} onClick={() => void confirmImport()}>
            {importing ? "正在导入…" : "确认导入"}
          </button>
        </div>
      </div>
    </WorldBookDialog>
  );

  if (!activeCard) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <p className="text-sm text-muted">还没有角色卡</p>
        <button className="btn btn-primary" onClick={addCard}>+ 新建角色卡</button>
        <button className="btn" disabled={!canImport} onClick={() => void chooseImport()}>导入 JSON / PNG</button>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {importDialog}
      </div>
    );
  }
  const hasContent = !isCharacterCardEmpty(activeCard) || Boolean(original) || getEmbeddedRegex(activeCard).length > 0 ||
    Boolean(cardRegexAssociations(activeCard)?.length) || linked.size > 0;

  const handleRemove = () => {
    const idx = cards.findIndex((c) => c.id === activeId);
    if (
      hasContent &&
      !window.confirm(
        `确定删除「${cardLabel(activeCard, idx)}」吗？此操作不可撤销。`,
      )
    )
      return;
    removeActive();
    removeLinksFor({ kind: "character", id: activeCard.id });
  };

  const set =
    (field: string) => (v: string) => updateActive({ [field]: v } as never);
  const card = activeCard;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-border bg-panel px-4">
        <button className="btn" onClick={addCard} title="新建角色卡（不删除已有卡）">
          新建
        </button>
        <select
          className="max-w-[200px] truncate rounded-md border border-border bg-panel-2 px-2 py-1.5 text-sm font-medium text-text"
          value={activeCard.id}
          onChange={(e) => selectCard(e.target.value)}
          title="切换角色卡（新建不会删除已有卡片）"
        >
          {cards.map((c, i) => (
            <option key={c.id} value={c.id}>
              {cardLabel(c, i)}
            </option>
          ))}
        </select>
        <span className="rounded bg-panel-2 px-2 py-0.5 text-xs text-muted">
          {STATUS_LABEL[status]}
        </span>
        <button className="btn btn-ghost" onClick={() => setLinkOpen(true)} title="与世界观/预设联动绑定">
          🔗 联动
        </button>
        <button
          className="btn btn-ghost"
          onClick={() =>
            pushSnapshot(
              "character",
              activeCard.id,
              `「${activeCard.name.trim() || "未命名"}」手动存档`,
              { targetId: activeCard.id, card: activeCard },
              "manual",
            )
          }
          title="手动保存当前内容到存档（每张卡保留最新一份手动存档）"
        >
          💾 存档
        </button>
        <button className="btn" onClick={() => duplicateCard(activeCard.id)} title="复制当前卡">
          复制
        </button>
        <span className="hidden whitespace-nowrap text-xs text-muted lg:inline">
          {savedAt
            ? `已自动保存 ${savedAt.toLocaleTimeString("zh-CN", { hour12: false })}`
            : "修改后自动保存"}
        </span>
        <div className="flex-1" />
        <button className="btn" disabled={!canImport} onClick={() => void chooseImport()}>
          导入 JSON / PNG
        </button>
        <button className="btn" disabled={!regexReady} onClick={() => setPreview({ kind: "card" })}>
          查看JSON
        </button>
        <button className="btn btn-primary" disabled={books === null || !regexReady} onClick={() => setExportOpen(true)}>
          导出角色卡
        </button>
        <button className="btn" disabled={!ready || !regexReady || books === null} onClick={() => setBatchOpen(true)}>批量导出</button>
        <button className="btn text-danger" onClick={handleRemove} title="删除当前卡">
          删除
        </button>
      </div>

      {notice && <p role="status" className="border-b border-border px-4 py-2 text-xs text-muted">{notice}</p>}
      {error && (
        <div role="alert" className="border-b border-border bg-danger/10 px-4 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-5 pb-8 xl:max-w-4xl 2xl:max-w-5xl">
          <section className="card space-y-3 p-3" aria-label="关联世界书">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">关联世界书</h2>
              <button className="btn" disabled={!ready || books === null} onClick={() => setLinkOpen(true)}>管理 AI 联动</button>
            </div>
            <p className="text-xs text-muted">「管理 AI 联动」决定创作时可参考哪些书。想把书带进卡文件，在「导出角色卡」里勾选。</p>
            {associatedBooks.length ? (
              <ul className="divide-y divide-border">
                {associatedBooks.map((book) => (
                  <li key={book.id} className="flex flex-wrap items-center gap-2 py-1 text-xs">
                    <span className="min-w-0 flex-1 break-words">
                      {book.name.trim() || "未命名世界书"} · {book.entries.length} 条
                      {linked.has(book.id) && " · AI 联动"}
                      {book.id === editable?.id && " · 内嵌书编辑版 · 默认封装"}
                    </span>
                    <button className="btn" onClick={() => setPreview({ kind: "worldbook", id: book.id })}>查看 JSON</button>
                    <button className="btn" onClick={() => onEditWorldBook(book.id)}>前往编辑</button>
                    {book.id === editable?.id && !linked.has(book.id) && (
                      <button className="btn" disabled={!ready} onClick={() =>
                        void saveLinks(replaceCharacterBookLink(links, card.id, undefined, book.id))
                      }>恢复 AI 联动</button>
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted">{books === null ? "正在读取世界书…" : "暂无可查看的关联世界书。"}</p>}
            {original && (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-xs font-semibold">
                  原内嵌世界书 · {(typeof original.name === "string" && original.name) || "未命名世界书"} · {original.entries.length} 条
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button className="btn" onClick={() => setPreview({ kind: "original" })}>查看原内嵌书</button>
                  {!editable && <button className="btn" disabled={!ready || books === null} onClick={() => {
                    const source = saveWithSource(card, true, card.embeddedWorldBookId);
                    if (source.book) setNotice("已提取并关联世界书「" + source.book.name + "」。");
                  }}>提取并关联</button>}
                </div>
                {!editable && card.embeddedWorldBookId && books !== null &&
                  <p className="text-xs text-muted">编辑版已失效，默认封装原内嵌书。</p>}
              </div>
            )}
          </section>
          <CardRpAssociations card={card} update={(rpResources) => updateActive({ rpResources })} />
          <CardRegexAssociations key={card.id} card={card} library={library} ready={regexReady}
            edit={onEditRegex} test={() => onTestRegex(card.id)}
            extract={() => {
              const { regexCount } = saveWithSource(card, false, undefined, true);
              if (regexCount) setNotice("已提取并关联 " + regexCount + " 条正则。");
            }}
            save={(regexAssociations, copies) => {
              saveWithSource({ ...card, regexAssociations, regexIds: undefined }, false, undefined, false, copies);
              setNotice("已保存角色卡正则关联。");
            }} />
          <Field label="角色名称 name" hint="单行" aiField="name">
            <input
              className="input"
              value={card.name}
              onChange={(e) => set("name")(e.target.value)}
              placeholder="角色名字"
            />
          </Field>

          <Field
            label="描述 description"
            hint="外貌、身份、背景、基本人物信息"
            aiField="description"
          >
            <textarea
              className="textarea"
              rows={7}
              value={card.description}
              onChange={(e) => set("description")(e.target.value)}
              placeholder="角色的外貌、身份、背景……"
            />
          </Field>

          <Field label="性格 personality" aiField="personality">
            <textarea
              className="textarea"
              rows={4}
              value={card.personality}
              onChange={(e) => set("personality")(e.target.value)}
              placeholder="角色性格……"
            />
          </Field>

          <Field label="场景 scenario" hint="对话发生的背景场景" aiField="scenario">
            <textarea
              className="textarea"
              rows={3}
              value={card.scenario}
              onChange={(e) => set("scenario")(e.target.value)}
              placeholder="场景……"
            />
          </Field>

          <Field label="首条消息 first_mes" hint="角色发出的第一条消息" aiField="first_mes">
            <textarea
              className="textarea"
              rows={9}
              value={card.first_mes}
              onChange={(e) => set("first_mes")(e.target.value)}
              placeholder="第一句话……"
            />
          </Field>

          <Field
            label="示例对话 mes_example"
            hint={'对话示例，使用 <START> 分隔多组，格式如：\n{{user}}: 你好\n{{char}}: ……'}
            aiField="mes_example"
          >
            <textarea
              className="textarea"
              rows={7}
              value={card.mes_example}
              onChange={(e) => set("mes_example")(e.target.value)}
              placeholder={'<START>\n{{user}}: …\n{{char}}: …'}
            />
          </Field>

          <details className="card group">
            <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-muted hover:text-text">
              <span className="mr-1 inline-block transition-transform group-open:rotate-90">▶</span>
              高级设置（system_prompt / tags / 备选开场白 等）
            </summary>
            <div className="space-y-5 border-t border-border p-4">
              <Field label="System Prompt system_prompt" hint="留空则使用用户设置" aiField="system_prompt">
                <textarea
                  className="textarea"
                  rows={3}
                  value={card.system_prompt}
                  onChange={(e) => set("system_prompt")(e.target.value)}
                />
              </Field>
              <Field label="Post History Instructions post_history_instructions" aiField="post_history_instructions">
                <textarea
                  className="textarea"
                  rows={3}
                  value={card.post_history_instructions}
                  onChange={(e) => set("post_history_instructions")(e.target.value)}
                />
              </Field>
              <Field label="创作者备注 creator_notes" hint="不会进入 Prompt" aiField="creator_notes">
                <textarea
                  className="textarea"
                  rows={2}
                  value={card.creator_notes}
                  onChange={(e) => set("creator_notes")(e.target.value)}
                />
              </Field>
              <Field label="标签 tags" hint="逗号分隔" aiField="tags">
                <input
                  className="input"
                  value={card.tags.join(", ")}
                  onChange={(e) =>
                    updateActive({
                      tags: e.target.value.split(/[,，]/).map((t) => t.trim()),
                    })
                  }
                  placeholder="原创, 赛博朋克"
                />
              </Field>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted">
                    备选开场白 alternate_greetings
                  </span>
                  <button
                    className="btn btn-ghost"
                    onClick={() =>
                      updateActive({
                        alternate_greetings: [...card.alternate_greetings, ""],
                      })
                    }
                  >
                    + 添加
                  </button>
                </div>
                {card.alternate_greetings.length === 0 && (
                  <p className="text-xs text-muted">暂无备选开场白。</p>
                )}
                <div className="space-y-2">
                  {card.alternate_greetings.map((g, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <textarea
                        className="textarea"
                        rows={3}
                        value={g}
                        onChange={(e) => {
                          const next = [...card.alternate_greetings];
                          next[i] = e.target.value;
                          updateActive({ alternate_greetings: next });
                        }}
                        placeholder={`备选开场白 ${i + 1}`}
                      />
                      <button
                        className="btn shrink-0"
                        onClick={() =>
                          updateActive({
                            alternate_greetings: card.alternate_greetings.filter(
                              (_, j) => j !== i,
                            ),
                          })
                        }
                      >
                        删除
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <Field label="创作者 creator" aiField="creator">
                  <input
                    className="input"
                    value={card.creator}
                    onChange={(e) => set("creator")(e.target.value)}
                  />
                </Field>
                <Field label="角色版本 character_version" aiField="character_version">
                  <input
                    className="input"
                    value={card.character_version}
                    onChange={(e) => set("character_version")(e.target.value)}
                  />
                </Field>
              </div>
            </div>
          </details>
        </div>
      </div>

      {importDialog}
      {preview && preview.kind !== "worldbook" && (
        <JsonPreview title={preview.kind === "original" ? "原内嵌世界书 JSON" : "角色卡 JSON"}
          json={preview.kind === "original" ? JSON.stringify(card.extra.character_book, null, 2) :
            prepareCharacterExport(card, [], editable ? "edited" : "keep", { container: "json", version: "v2" }, editable,
              packageCharacterRegex(card, library)).json}
          onClose={() => setPreview(undefined)}
        />
      )}
      {previewBook && <JsonPreview title={(previewBook.name.trim() || "未命名世界书") + " · 世界书 JSON"}
        json={worldBookToJsonText(previewBook)} onClose={() => setPreview(undefined)} />}
      {exportOpen && (
        <CharacterExportDialog key={card.id} card={card} books={workingBooks}
          linkedIds={linked} regexLibrary={library} onClose={() => setExportOpen(false)} />
      )}
      {batchOpen && <CharacterBatchExport cards={cards} books={workingBooks} links={links} activeId={card.id} regexLibrary={library}
        onClose={() => setBatchOpen(false)} />}
      {linkOpen && (
        <LinkPanel
          self={{ kind: "character", id: card.id }}
          selfLabel={`角色卡「${card.name.trim() || "未命名"}」`}
          onClose={() => setLinkOpen(false)}
        />
      )}
    </div>
  );
}

function Field({
  label,
  hint,
  aiField,
  children,
}: {
  label: string;
  hint?: ReactNode;
  /** 支持字段级 AI 修改的字段名 */
  aiField?: string;
  children: ReactNode;
}) {
  const { modifyField } = useCharacterCtx();
  const [open, setOpen] = useState(false);
  const [instr, setInstr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    if (!aiField || !instr.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    const res = await modifyField(aiField, instr.trim());
    setBusy(false);
    setMsg({ ok: res.ok, text: res.message });
    if (res.ok) {
      setOpen(false);
      setInstr("");
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="label">
          {label}
          {hint && (
            <span className="ml-2 whitespace-pre-line font-normal text-muted/70">{hint}</span>
          )}
        </span>
        {aiField && (
          <button
            className="shrink-0 text-xs text-accent hover:underline"
            onClick={() => {
              setOpen((v) => !v);
              setMsg(null);
            }}
          >
            AI修改
          </button>
        )}
      </div>
      {children}
      {open && aiField && (
        <div className="mt-2 space-y-2 rounded-md border border-accent/30 bg-accent/5 p-2">
          <textarea
            className="textarea resize-none"
            rows={2}
            value={instr}
            onChange={(e) => setInstr(e.target.value)}
            placeholder="你希望 AI 如何修改这个字段？例如：更傲娇一些，但不要恶毒"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button
              className="btn btn-ghost"
              onClick={() => {
                setOpen(false);
                setInstr("");
                setMsg(null);
              }}
            >
              取消
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void run()}>
              {busy ? "修改中…" : "执行"}
            </button>
          </div>
        </div>
      )}
      {msg && (
        <div className={"mt-1 text-xs " + (msg.ok ? "text-emerald-400" : "text-danger")}>
          {msg.text}
        </div>
      )}
    </div>
  );
}

function JsonPreview({ json, title, onClose }: { json: string; title: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="card flex h-[80vh] w-full max-w-3xl flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
          <span className="text-sm font-semibold">{title}</span>
          <div className="flex-1" />
          <button
            className="btn"
            onClick={() => {
              void navigator.clipboard.writeText(json).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? "已复制 ✓" : "复制"}
          </button>
          <button className="btn" onClick={onClose} autoFocus>
            关闭
          </button>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto bg-bg p-4 text-xs leading-relaxed text-text/90">
          {json}
        </pre>
      </div>
    </div>
  );
}
