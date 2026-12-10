import { useEffect, useState } from "react";
import { PAGES, type PageId } from "./types";
import { simulationKey, type SimulationSelection } from "./features/simulation/simulation";
import { useSimulation } from "./features/simulation/useSimulation";
import type { RegexTestTarget } from "./types/regex";
import { useChat } from "./features/chat/useChat";
import ChatPanel from "./components/ChatPanel";
import CharacterPage from "./pages/CharacterPage";
import WorldBookPage from "./pages/WorldBookPage";
import PresetPage from "./pages/PresetPage";
import ArchivePage from "./pages/ArchivePage";
import RegexPage from "./pages/RegexPage";
import { RegexAuthoringSettings, RegexAiReviewDialog, RegexAuthorization } from "./features/regex/RegexAuthoring";
import { useRegexAuthoring } from "./features/regex/useRegexAuthoring";
import { useRegexWorkbench } from "./features/regex/useRegexWorkbench";
import { useRegexLibrary } from "./features/regex/regexContext";
import ProtocolPage from "./pages/ProtocolPage";
import { ProtocolAuthoringSettings, ProtocolAuthorization, ProtocolReview } from "./features/protocol/ProtocolAuthoring";
import { useProtocols } from "./features/protocol/protocolContext";
import { useProtocolAuthoring } from "./features/protocol/useProtocolAuthoring";
import SettingsPage from "./pages/SettingsPage";
import { useCharacterCtx } from "./features/character/characterContext";
import { useWorldBookCtx } from "./features/worldbook/worldbookContext";
import { usePresetCtx } from "./features/preset/presetContext";
import { useWorkspace } from "./storage/workspaceContext";
import { THEME_LABELS, type ThemeId } from "./storage/workspace";

/**
 * 所有页面常驻（hidden 切换）：聊天记录与流式输出不中断。
 * 顶部导航：角色卡 / 世界书 / 预设 / 正则 / 存档 / 设置 + 自动保存时间。
 */
export default function App() {
  const [page, setPage] = useState<PageId>("character");
  const { theme, toggleTheme, setTheme } = useWorkspace();
  const character = useCharacterCtx();
  const worldbook = useWorldBookCtx();
  const preset = usePresetCtx();
  const { savedAt: regexSavedAt, library: regexLibrary } = useRegexLibrary();
  const work = useRegexWorkbench();
  const protocols = useProtocols();
  const protocolChat = useChat("protocol");
  const protocolAi = useProtocolAuthoring(work, protocolChat);
  const regexChat = useChat("regex");
  const regexAi = useRegexAuthoring(work, character.cards ?? [], regexChat);
  const [workspaceView, changeWorkspaceView] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const simulation = useSimulation();
  const setWorkspaceView = (value: boolean) => { setSimOpen(false); changeWorkspaceView(value); };
  const simulate = (seed?: Partial<SimulationSelection>) => {
    if (seed) simulation.start(seed);
    setSimOpen(true);
    changeWorkspaceView(true);
    setPage("regex");
  };
  const simulateApplied = (keys: string[]) => {
    const queue: RegexTestTarget[] = [];
    const resources: string[] = [];
    for (const key of keys) {
      const [kind, id] = JSON.parse(key) as [string, string];
      if (kind === "group" || kind === "script") queue.push({ kind, id });
      if (kind === "card" || kind === "entry") resources.push(key);
    }
    simulate({ resources, queue });
  };
  const [regexAiOpen, setRegexAiOpen] = useState(false);
  const hasRegex = regexLibrary.entries.some(({ id }) => id === work.state.scriptId);
  const selectRegex = (id?: string) => {
    work.update({ scriptId: id ?? "" });
    if (!id && regexAi.scope !== "any") regexAi.setScope("any");
  };
  const content = {
    character: <CharacterPage simulate={(id) => simulate({ resources: [simulationKey("card", id)], queue: [{ kind: "card", id }] })}
      onEditWorldBook={(id) => {
      worldbook.selectBook(id);
      setPage("worldbook");
    }} onEditRegex={(id) => {
      selectRegex(id);
      setWorkspaceView(false);
      setPage("regex");
    }} onTestRegex={(id) => {
      work.update({ purpose: "preview", preview: "player", mode: "sequence", sequence: [{ kind: "card", id }] });
      setWorkspaceView(true);
      setPage("regex");
    }} />,
    worldbook: <WorldBookPage visible={page === "worldbook"} simulate={(bookId, entryId) => simulate({ resources: [simulationKey("entry", bookId, entryId)] })} />,
    preset: <PresetPage onEditRegex={(id) => {
      selectRegex(id);
      setWorkspaceView(false);
      setPage("regex");
    }} onTestRegex={(id) => {
      work.update({ purpose: "preview", preview: "player", mode: "sequence", sequence: [{ kind: "preset", id }] });
      setWorkspaceView(true);
      setPage("regex");
    }} />,
    protocol: <ProtocolPage onReview={protocolAi.propose} onWorkbench={(protocolId, input, kind) => {
      const groups = regexLibrary.groups.filter(({ outputProtocolIds }) => outputProtocolIds?.includes(protocolId));
      const scripts = regexLibrary.entries.filter(({ protocolBindings }) => protocolBindings?.some((item) => item.protocolId === protocolId));
      const sequence = [...groups.map(({ id }) => ({ kind: "group" as const, id })),
        ...scripts.map(({ id }) => ({ kind: "script" as const, id }))];
      work.update({ purpose: "protocol", input, protocolId, templateId: "", protocolAliases: kind === "alias",
        protocolExpectation: kind === "missing" || kind === "malformed" ? "invalid" : "valid",
        mode: sequence.length > 1 || groups.length ? "sequence" : "single", sequence,
        scriptId: scripts[0]?.id ?? "", stage: scripts[0]?.script.markdownOnly ? "display"
          : scripts[0]?.script.promptOnly ? "prompt" : "direct",
      });
      setWorkspaceView(true);
      setPage("regex");
    }} />,
    regex: <RegexPage requestedId={work.state.scriptId} onSelect={selectRegex} work={work}
      workspaceView={workspaceView} active={page === "regex"} setWorkspaceView={setWorkspaceView}
      refer={(value) => { regexAi.refer(value); setRegexAiOpen(true); }}
      referProtocol={(value) => { protocolAi.refer(value); setPage("protocol"); }} onPrecision={regexAi.setSelection}
      simulation={simulation} simOpen={simOpen}
      openSimulation={(groupId) => simulate(groupId ? { queue: [{ kind: "group", id: groupId }] } : undefined)}
      repair={(evidence) => { protocolAi.referSimulation(evidence); setPage("protocol"); }}
      aiOpen={regexAiOpen} toggleAi={() => setRegexAiOpen(!regexAiOpen)} />,
    archive: <ArchivePage />,
    settings: <SettingsPage />,
  };

  useEffect(() => {
    // 原生拖放关闭后，拦截外部文件的默认导航。附件仍通过文件选择器导入。
    const preventFileNavigation = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);

  // 自动保存时间：显示最近一次保存
  const savedTimes = [character.savedAt, worldbook.savedAt, preset.savedAt, regexSavedAt].filter(
    (t): t is Date => t instanceof Date,
  );
  const latestSaved = savedTimes.length
    ? new Date(Math.max(...savedTimes.map((t) => t.getTime())))
    : null;

  return (
    <div className="flex h-full flex-col bg-bg text-text">
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-panel px-3">
        <span className="mr-4 text-sm font-semibold tracking-wide text-accent">
          ST Card Maker
        </span>
        <nav className="flex items-center gap-1">
          {PAGES.map((p) => (
            <button
              key={p.id}
              onClick={() => setPage(p.id)}
              className={
                "rounded-md px-3 py-1.5 text-sm transition-colors " +
                (p.id === page
                  ? "bg-panel-2 font-medium text-text"
                  : "text-muted hover:bg-panel-2/60 hover:text-text")
              }
            >
              {p.title}
            </button>
          ))}
        </nav>
        <div className="flex-1" />
        {latestSaved && (
          <span className="hidden whitespace-nowrap text-xs text-muted md:inline">
            已自动保存{" "}
            {latestSaved.toLocaleTimeString("zh-CN", { hour12: false })}
          </span>
        )}
        <select
          className="rounded-md border border-border bg-panel-2 px-2 py-1 text-xs text-muted"
          value={theme}
          onChange={(e) => setTheme(e.target.value as ThemeId)}
          title="选择主题"
        >
          {(Object.keys(THEME_LABELS) as ThemeId[]).map((t) => (
            <option key={t} value={t}>
              {THEME_LABELS[t]}
            </option>
          ))}
        </select>
        <button
          className="rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-panel-2 hover:text-text"
          onClick={toggleTheme}
          title="循环切换主题"
        >
          {THEME_LABELS[theme]}
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {PAGES.filter((p) => p.id === "character" || p.id === "worldbook" || p.id === "preset" || p.id === "regex" || p.id === "protocol").map((p) => (
          <aside
            key={p.id}
            className={
              "w-[38%] min-w-[340px] max-w-[600px] shrink-0 flex-col border-r border-border bg-panel " +
              (p.id === page && (p.id !== "regex" || regexAiOpen) ? "flex" : "hidden")
            }
          >
            {p.id === "protocol" && <ProtocolAuthoringSettings ai={protocolAi} simulate={simulateApplied} returnToSimulation={() => simulate()} />}
            {p.id === "regex" && <RegexAuthoringSettings ai={regexAi} selected={hasRegex} />}
            <ChatPanel
              page={p}
              chat={p.id === "protocol" ? protocolChat : p.id === "regex" ? regexChat : undefined}
              authorizedRetry={p.id === "protocol" ? protocolAi.retry : p.id === "regex" ? regexAi.retry : undefined}
              consumeRetry={p.id === "protocol" ? protocolAi.consumeRetry : p.id === "regex" ? regexAi.consumeRetry : undefined}
              onOpenSettings={() => setPage("settings")}
              extraContext={p.id === "regex" ? regexAi.referenceContext : p.id === "protocol" ? protocolAi.referenceContext : undefined}
              requestAction={p.id === "regex" ? "生成正则计划" : p.id === "protocol" ? "生成协同计划" : undefined}
              awaitingReview={p.id === "regex" ? Boolean(regexAi.review) : p.id === "protocol" && Boolean(protocolAi.review)}
              extraUndo={p.id === "regex" ? { depth: regexAi.undoDepth, fn: regexAi.undoLast }
                : p.id === "protocol" ? { depth: protocols.undoDepth, fn: protocols.undoLast } : undefined}
              controller={
                p.id === "character"
                  ? character.controller
                  : p.id === "worldbook"
                    ? worldbook.controller
                    : p.id === "preset"
                      ? preset.controller
                      : p.id === "protocol" ? protocolAi.controller : regexAi.controller
              }
            />
          </aside>
        ))}
        {PAGES.map((p) => (
          <main
            key={p.id}
            className={
              "body-font-zone min-w-0 flex-1 " + (p.id === page ? "block" : "hidden")
            }
          >
            {content[p.id]}
          </main>
        ))}
      </div>
      {page === "protocol" && protocolAi.review && (protocolAi.requests.length
        ? <ProtocolAuthorization key={protocolAi.review.plan.summary} ai={protocolAi} />
        : <ProtocolReview {...protocolAi.review} close={protocolAi.closeReview} confirm={protocolAi.confirm} />)}
      {page === "regex" && regexAi.review && (regexAi.requests.length
        ? <RegexAuthorization ai={regexAi} cards={character.cards ?? []} />
        : <RegexAiReviewDialog ai={regexAi} cards={character.cards ?? []} />)}
    </div>
  );
}
