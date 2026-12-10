import { useEffect, useMemo, useRef, useState } from "react";
import { confirmContext, prepareChatRequest, sendChatRequest } from "../../ai/chat";
import { ResourceTree } from "../../components/ResourceTree";
import { folderResourceNodes, type ResourceNode } from "../../components/resourceTreeData";
import { useWorkspace } from "../../storage/workspaceContext";
import type { RegexTestTarget } from "../../types/regex";
import { genId } from "../../utils/id";
import { useCharacterCtx } from "../character/characterContext";
import { usePresetCtx } from "../preset/presetContext";
import { useProtocols } from "../protocol/protocolContext";
import { useRegexLibrary } from "../regex/regexContext";
import { RegexOrderList } from "../regex/RegexPicker";
import { RegexPlayerPreview } from "../regex/RegexPlayerPreview";
import { RegexTextEditor } from "../regex/RegexTextEditor";
import { RegexStepDetails } from "../regex/RegexStepDetails";
import { reorderItems } from "../regex/regexData";
import { runRegexTest } from "../regex/runRegexTest";
import type { useRegexWorkbench } from "../regex/useRegexWorkbench";
import { newTemplate } from "../regex/workbenchData";
import { resolveWorkbenchTargets } from "../regex/workbenchEngine";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { useWorldBookCtx } from "../worldbook/worldbookContext";
import {
  composeSimulationMessages, evaluateSimulation, simulationContext, simulationKey, simulationTargetKey,
  type SimulationEvidence, type SimulationRequest, type SimulationTurn,
} from "./simulation";
import type { useSimulation } from "./useSimulation";

function TurnReport({ turn }: { turn: SimulationTurn }) {
  const { run, protocol } = turn.evaluation;
  const executed = run.steps.filter(({ result }) => result && !result.skipped);
  const matches = executed.reduce((sum, step) => sum + (step.result?.matches.length ?? 0), 0);
  const input = turn.editedRaw ?? turn.raw;
  const absent = turn.marker && !input.includes(turn.marker);
  return <div className="space-y-2">
    <p className="text-xs" role="status">
      {absent ? "原文未找到预期区块标记。" : protocol?.inputIssues.length ? "原文有选定协议的格式问题。" :
        !executed.length ? "没有适用的正则执行。请核对队列、启用状态和运行层。" :
        !matches ? (turn.marker ? "找到了目标标记，正则没有匹配。" : "正则没有匹配。可填写区块标记，区分缺少区块和匹配失败。") :
        turn.expectedReplacement && !run.player.includes(turn.expectedReplacement) ? "正则匹配成功，显示层替换源码缺少预期文字。" :
        "正则共匹配 " + matches + " 次。可对照替换源码、玩家视图和隔离预览说明。"}
    </p>
    <details>
      <summary className="cursor-pointer text-sm">完整模型原始回复</summary>
      <RegexTextEditor label="模型原始回复" value={turn.raw} rows={6} />
      {turn.editedRaw !== undefined && <RegexTextEditor label="手动调整后的测试原文" value={turn.editedRaw} rows={5} />}
    </details>
    <details>
      <summary className="cursor-pointer text-sm">替换源码与 AI 视图</summary>
      <RegexTextEditor label="玩家视图替换源码" value={run.player} rows={5} />
      <RegexTextEditor label="AI 视图（提示词层）" value={run.ai} rows={5} />
    </details>
    <details>
      <summary className="cursor-pointer text-sm">每条正则的匹配与捕获（{matches} 次匹配）</summary>
      {run.steps.map((step) => <RegexStepDetails key={step.stage + step.key} step={{ ...step, source: step.source + " · " +
        (step.stage === "display" ? "显示层" : step.stage === "prompt" ? "提示词层" : "消息层") }} />)}
    </details>
    {protocol && <details>
      <summary className="cursor-pointer text-sm">输出协议验证 · {protocol.verdict}</summary>
      <ul className="list-disc pl-5 text-xs">
        {[...protocol.inputIssues, ...protocol.captureIssues].map((item, index) => <li key={index}>{item}</li>)}
      </ul>
    </details>}
    {turn.request && <details>
      <summary className="cursor-pointer text-sm">查看本轮实际发送的测试上下文</summary>
      <RegexTextEditor label="实际发送的测试上下文" value={formatRequest(turn.request)} rows={8} />
    </details>}
  </div>;
}

function formatRequest(request: SimulationRequest) {
  return request.model + "\n\n【系统资料】\n" + request.system.map(({ text }) => text).join("") +
    request.messages.map(({ role, content }) => "\n\n【" + (role === "user" ? "用户" : "模型") + "】\n" + content).join("");
}

export function SimulationPanel({ simulation, work, visible, close, repair }: {
  simulation: ReturnType<typeof useSimulation>;
  work: ReturnType<typeof useRegexWorkbench>;
  visible: boolean;
  close(): void;
  repair(evidence: SimulationEvidence): void;
}) {
  const { apiProfiles, theme } = useWorkspace();
  const { cards } = useCharacterCtx();
  const { books } = useWorldBookCtx();
  const { presets } = usePresetCtx();
  const { protocols } = useProtocols();
  const { library, updateLibrary } = useRegexLibrary();
  const { active } = simulation;
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [partial, setPartial] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ turn: SimulationTurn; mode: "raw" | "user" | "expectation"; text: string; marker: string; replacement: string }>();
  const [sample, setSample] = useState<{ turn: SimulationTurn; name: string; target: string; expected: string; checkExpected: boolean }>();
  const [previewId, setPreviewId] = useState<string>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { setInput(""); setPreviewId(undefined); setError(""); }, [active?.id]);

  const { nodes, targets } = useMemo(() => {
    const nodes: ResourceNode[] = [];
    const targets = new Map<string, RegexTestTarget>();
    const root = (kind: string, label: string) => {
      const id = simulationKey("type", kind);
      nodes.push({ id, label });
      return id;
    };
    const leaf = (parent: string, kind: string, id: string, label: string) => {
      const key = simulationKey(kind, id);
      nodes.push({ id: key, parent, key, label });
      return key;
    };
    const world = root("book", "世界书");
    for (const book of books ?? []) {
      const id = leaf(world, "book", book.id, book.name || "未命名世界书");
      nodes.push(...folderResourceNodes(id, book, (entry) => ({
        key: simulationKey("entry", book.id, entry.id), label: entry.name || entry.keys.join(" / ") || "未命名条目",
      })).map((node) => {
        const [, kind, id] = JSON.parse(node.id) as [string, string, string];
        return kind === "folder" ? { ...node, key: simulationKey("folder", book.id, id) } : node;
      }));
    }
    const characters = root("card", "角色卡");
    const cardQueues = root("cardQueue", "角色卡实际正则队列");
    for (const card of cards ?? []) {
      const label = card.name || "未命名角色卡";
      leaf(characters, "card", card.id, label);
      targets.set(leaf(cardQueues, "cardQueue", card.id, label), { kind: "card", id: card.id });
    }
    const presetRoot = root("preset", "预设");
    const presetQueues = root("presetQueue", "预设正则队列");
    for (const preset of presets ?? []) {
      const label = preset.name || "未命名预设";
      leaf(presetRoot, "preset", preset.id, label);
      targets.set(leaf(presetQueues, "presetQueue", preset.id, label), { kind: "preset", id: preset.id });
    }
    const protocolRoot = root("protocol", "输出协议");
    for (const protocol of protocols) leaf(protocolRoot, "protocol", protocol.id, protocol.name);
    const regexRoot = root("script", "正则");
    nodes.push(...folderResourceNodes(regexRoot, library, ({ id, script }) => {
      const key = simulationKey("script", id);
      targets.set(key, { kind: "script", id });
      return { key, label: script.scriptName || "未命名正则" };
    }));
    const groupRoot = root("group", "正则组");
    const scripts = new Map(library.entries.map((entry) => [entry.id, entry]));
    for (const group of library.groups) {
      const parent = leaf(groupRoot, "group", group.id, group.name || "未命名正则组");
      targets.set(parent, { kind: "group", id: group.id });
      for (const id of group.scriptIds) {
        const member = scripts.get(id);
        if (member) nodes.push({ id: simulationKey(parent, id), parent, key: simulationKey("script", id), label: member.script.scriptName });
      }
    }
    const templateRoot = root("template", "公共原文模板");
    for (const template of work.templates) {
      const parent = template.category ? simulationKey(templateRoot, template.category) : templateRoot;
      if (template.category && !nodes.some(({ id }) => id === parent)) nodes.push({ id: parent, parent: templateRoot, label: template.category });
      leaf(parent, "template", template.id, template.name);
    }
    return { nodes, targets };
  }, [books, cards, presets, protocols, library, work.templates]);

  if (!visible || !active) return null;
  const { selection, turns } = active;
  const profile = selection.profileId ? apiProfiles.find(({ id }) => id === selection.profileId) : apiProfiles[0];
  const model = profile?.models.includes(selection.model) ? selection.model : profile?.models[0];
  const context = () => simulationContext(selection, books ?? [], cards ?? [], presets ?? [], protocols);
  const scripts = () => resolveWorkbenchTargets(library, cards ?? [], selection.queue, presets ?? []);
  const selected = new Set([...selection.resources, ...selection.queue.map(simulationTargetKey)]);
  const protocolKey = selection.resources.find((key) => protocols.some(({ id }) => simulationKey("protocol", id) === key)) ?? "";
  const isProtocolKey = (key: string) => (JSON.parse(key) as string[])[0] === "protocol";
  const templates = work.templates.filter(({ id }) => selected.has(simulationKey("template", id)));
  const labels = new Map(nodes.filter(({ key }) => key).map(({ key, label }) => [key, label]));
  const viewTurn = turns.find(({ id }) => id === previewId) ?? turns[turns.length - 1];
  const patch = (fn: Parameters<typeof simulation.patchThread>[1]) => simulation.patchThread(active.id, fn);
  const selectResources = (keys: string[], on: boolean) => patch((thread) => {
    const queue = new Map(thread.selection.queue.map((target) => [simulationTargetKey(target), target]));
    const resources = new Set(thread.selection.resources);
    for (const key of keys) {
      const target = targets.get(key) ?? queue.get(key);
      if (target) {
        if (on) queue.set(key, target);
        else queue.delete(key);
      } else if (on) {
        if ((JSON.parse(key) as string[])[0] === "protocol") {
          for (const old of resources) if ((JSON.parse(old) as string[])[0] === "protocol") resources.delete(old);
        }
        resources.add(key);
      } else {
        resources.delete(key);
      }
    }
    return { ...thread, selection: { ...thread.selection, resources: [...resources], queue: [...queue.values()] } };
  });

  async function execute(user: string, index = turns.length, manual?: string, original?: SimulationTurn) {
    if (pending.current || !user.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setPartial("");
    try {
      const { system, references, protocol } = context();
      const rules = scripts();
      let request: SimulationRequest | undefined = original?.request;
      let raw = original?.raw ?? manual ?? "";
      if (manual === undefined && !original) {
        if (!profile || !model) throw new Error("请先选择一份已有 API 配置和模型。");
        const messages = await composeSimulationMessages(turns.slice(0, index), user, rules, runRegexTest, controller.signal);
        request = { system, messages, model };
        const prepared = prepareChatRequest({ ...request, profile });
        if (!confirmContext(prepared.budget)) return;
        const result = await sendChatRequest(prepared, { signal: controller.signal, onDelta: (text) => setPartial((last) => last + text) });
        raw = result.text;
        if (!raw.trim()) throw new Error("模型没有返回正文。");
      }
      const tested = original ? manual ?? raw : raw;
      const evaluation = await evaluateSimulation(tested, rules, library, protocol, references, runRegexTest,
        original ? (turns.length - index - 1) * 2 : 0, controller.signal);
      controller.signal.throwIfAborted();
      const previous = original ?? turns[index];
      const turn: SimulationTurn = {
        id: previous?.id ?? genId(), user, raw, request, evaluation, queue: selection.queue,
        editedRaw: original && manual !== raw ? manual : undefined, expectation: previous?.expectation,
        marker: previous?.marker, expectedReplacement: previous?.expectedReplacement,
      };
      patch((thread) => ({ ...thread, name: thread.turns.length ? thread.name : user.slice(0, 22),
        turns: original ? thread.turns.map((item) => item.id === turn.id ? turn : item) : [...thread.turns.slice(0, index), turn],
      }));
      setPreviewId(turn.id);
      if (!previous) setInput("");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      pending.current = null;
      setBusy(false);
      setPartial("");
    }
  }

  function useInRepair(turn: SimulationTurn) {
    const { run, protocol, references } = turn.evaluation;
    repair({ user: turn.user, raw: turn.raw, testedText: turn.editedRaw ?? turn.raw,
      expectation: [turn.expectation, turn.marker && "预期区块标记：" + turn.marker,
        turn.expectedReplacement && "预期替换文字：" + turn.expectedReplacement].filter(Boolean).join("\n"),
      references, queue: turn.queue ?? [], run, protocol });
  }

  return <div className="min-h-0 flex-1 overflow-auto p-4">
    <div className="mx-auto max-w-5xl space-y-3">
      <header className="card space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold">模拟 RP</h2>
          <button className="btn" onClick={close}>回到正则工作台</button>
        </div>
        <p className="text-xs text-muted">手动注入所选正文和启用的预设提示词。完整客户端的世界书触发、角色卡拼装和扩展运行时由实际客户端处理。</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="min-w-32 text-xs">测试对话
            <select className="input" value={active.id} disabled={busy} onChange={(event) => simulation.select(event.target.value)}>
              {simulation.store?.threads.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="btn" disabled={busy} onClick={() => simulation.start()}>新建测试对话</button>
          <button className="btn" disabled={busy || !turns.length} onClick={() => {
            if (window.confirm("清空当前模拟对话的消息？")) patch((thread) => ({ ...thread, turns: [], name: "新模拟对话" }));
          }}>清空消息</button>
          <button className="btn text-danger" disabled={busy} onClick={() => {
            if (window.confirm("删除当前模拟记录？")) simulation.remove(active.id);
          }}>删除模拟记录</button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-32 text-xs">模拟 API 配置
            <select className="input" value={profile?.id ?? ""} disabled={busy} onChange={(event) => {
              const profileId = event.target.value;
              patch((thread) => ({ ...thread, selection: { ...thread.selection, profileId, model: "" } }));
            }}>
              {!profile && <option value="">请在设置中添加 API 配置</option>}
              {apiProfiles.map(({ id, name, type }) => <option key={id} value={id}>{name || type}</option>)}
            </select>
          </label>
          <label className="min-w-32 text-xs">模拟模型
            <select className="input" value={model ?? ""} disabled={busy} onChange={(event) => {
              const model = event.target.value;
              patch((thread) => ({ ...thread, selection: { ...thread.selection, model } }));
            }}>
              {!model && <option value="">请选择模型</option>}
              {profile?.models.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <button className="btn" disabled={busy} onClick={() => setOpen(true)}>选择模拟资源（{selected.size}）</button>
        </div>
        <details>
          <summary className="cursor-pointer text-xs">查看当前手动注入资料</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{(() => {
            try { return context().system.map(({ text }) => text).join(""); }
            catch (error) { return String(error); }
          })()}</pre>
        </details>
      </header>
      {turns.map((turn, index) => <article key={turn.id} className="card space-y-2 p-3">
        <h3 className="font-medium">第 {index + 1} 轮</h3>
        <p className="whitespace-pre-wrap break-words text-sm">{turn.user}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => setPreviewId(turn.id)}>查看玩家视图</button>
          <button className="btn" disabled={busy || !model} onClick={() => {
            if (index === turns.length - 1 || window.confirm("重新生成此轮会清除之后的模拟消息。")) void execute(turn.user, index);
          }}>重新生成此轮</button>
          <button className="btn" disabled={busy || !model} onClick={() => setEdit({ turn, mode: "user", text: turn.user, marker: "", replacement: "" })}>编辑剧情并重发</button>
          <button className="btn" disabled={busy} onClick={() => setEdit({ turn, mode: "raw", text: turn.editedRaw ?? turn.raw, marker: "", replacement: "" })}>编辑原文并重跑正则</button>
          <button className="btn" disabled={busy} onClick={() => void execute(turn.user, index, turn.raw, turn)}>用原始回复重测</button>
          <button className="btn" onClick={() => setEdit({ turn, mode: "expectation", text: turn.expectation ?? "",
            marker: turn.marker ?? "", replacement: turn.expectedReplacement ?? "" })}>填写预期效果</button>
          <button className="btn" disabled={busy} onClick={() => useInRepair(turn)}>发送此轮到协同创作</button>
          <button className="btn" onClick={() => setSample({ turn, name: active.name + " · 第 " + (index + 1) + " 轮", target: "", expected: "", checkExpected: false })}>保存原始回复为样本</button>
        </div>
        {turn.expectation && <p className="text-xs text-muted">预期效果　{turn.expectation}</p>}
        {viewTurn?.id === turn.id && <RegexPlayerPreview text={turn.evaluation.run.player} width={work.state.width} theme={theme === "dark" ? "dark" : "light"} />}
        <TurnReport turn={turn} />
      </article>)}
      {(error || simulation.error) && <p role="alert" className="text-sm text-danger">{error || simulation.error}</p>}
      {!!partial && <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap text-sm">{partial}</pre>}
      <form className="card space-y-2 p-3" onSubmit={(event) => { event.preventDefault(); void execute(input); }}>
        <label className="text-xs">模拟剧情消息
          <textarea className="textarea block" rows={3} value={input} disabled={busy} onChange={(event) => setInput(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy || !input.trim() || !model}>发送给模型</button>
          {busy && <button type="button" className="btn" onClick={() => pending.current?.abort()}>停止</button>}
          {templates.map((template) => <button type="button" className="btn" key={template.id} disabled={busy}
            onClick={() => void execute(input.trim() || "模板回归 · " + template.name, turns.length, template.input)}>用模板重测 · {template.name}</button>)}
        </div>
      </form>
    </div>
    {open && <WorldBookDialog title="选择模拟资源" close={() => setOpen(false)} wide>
      <div className="space-y-2">
        <p className="text-xs text-muted">勾选世界书或文件夹会发送其中的全部正文，包括手选的停用条目。可单独选择条目。正则组、角色卡和预设的正则队列按当前关联执行。</p>
        <ResourceTree nodes={nodes} label="搜索模拟资源" storageKey="simulation-resources" noneLabel="不使用输出协议"
          single={{ selected: protocolKey, eligible: isProtocolKey,
            change: (key) => key ? selectResources([key], true) : selectResources([protocolKey], false),
          }} channels={[
          { label: "注入或选用", selected, eligible: (key) => !targets.has(key) && !isProtocolKey(key), change: selectResources },
          { label: "加入队列", selected, eligible: (key) => targets.has(key), change: selectResources, batch: true },
        ]} />
        <RegexOrderList rows={selection.queue.map((target) => ({ key: simulationTargetKey(target),
          name: labels.get(simulationTargetKey(target)) ?? "引用已失效" }))}
          onMove={(index, delta) => patch((thread) => ({ ...thread, selection: { ...thread.selection,
            queue: reorderItems(thread.selection.queue, index, delta) } }))}
          onRemove={(index) => selectResources([simulationTargetKey(selection.queue[index])], false)} />
        <button className="btn btn-primary" onClick={() => setOpen(false)}>完成选择</button>
      </div>
    </WorldBookDialog>}
    {edit && <WorldBookDialog title={edit.mode === "expectation" ? "本轮预期效果" : edit.mode === "raw" ? "调整测试原文" : "编辑模拟剧情"} close={() => setEdit(undefined)}>
      <div className="space-y-2">
        <RegexTextEditor label={edit.mode === "expectation" ? "给协同 AI 的预期说明" : "本轮文字"} value={edit.text}
          rows={6} onChange={(text) => setEdit({ ...edit, text })} />
        {edit.mode === "expectation" && <>
          <label className="text-xs">预期区块标记（选填）<input className="input" value={edit.marker}
            onChange={(event) => setEdit({ ...edit, marker: event.target.value })} /></label>
          <label className="text-xs">预期出现在替换源码的文字（选填）<input className="input" value={edit.replacement}
            onChange={(event) => setEdit({ ...edit, replacement: event.target.value })} /></label>
        </>}
        <button className="btn btn-primary" disabled={busy} onClick={() => {
          const index = turns.findIndex(({ id }) => id === edit.turn.id);
          if (edit.mode === "expectation") patch((thread) => ({ ...thread, turns: thread.turns.map((item) =>
            item.id === edit.turn.id ? { ...item, expectation: edit.text, marker: edit.marker, expectedReplacement: edit.replacement } : item) }));
          else if (edit.mode === "raw") void execute(edit.turn.user, index, edit.text, edit.turn);
          else {
            if (index < turns.length - 1 && !window.confirm("重发此轮会清除之后的模拟消息。")) return;
            void execute(edit.text, index);
          }
          setEdit(undefined);
        }}>{edit.mode === "expectation" ? "保存预期" : edit.mode === "raw" ? "重新执行正则" : "重新请求模型"}</button>
      </div>
    </WorldBookDialog>}
    {sample && <WorldBookDialog title="保存原始回复为样本" close={() => setSample(undefined)}>
      <div className="space-y-2">
        <label className="text-xs">样本名称<input className="input" value={sample.name}
          onChange={(event) => setSample({ ...sample, name: event.target.value })} /></label>
        <ResourceTree label="搜索专属样本目标" storageKey="simulation-sample" noneLabel="保存为公共原文模板"
          nodes={nodes.filter(({ key, id }) => key && targets.get(key)?.kind === "script" || id.includes("script"))}
          single={{ selected: sample.target, change: (target) => setSample({ ...sample, target }) }} />
        {sample.target && <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={sample.checkExpected} onChange={(event) => setSample({ ...sample, checkExpected: event.target.checked })} />
          为专属样本加入精确的替换预期
        </label>}
        {sample.target && sample.checkExpected && <RegexTextEditor label="预期的完整替换文字" value={sample.expected} rows={4}
          onChange={(expected) => setSample({ ...sample, expected })} />}
        <button className="btn btn-primary" disabled={!sample.name.trim()} onClick={() => {
          const { turn, name, target, expected, checkExpected } = sample;
          const options = turn.evaluation.run.options;
          const script = targets.get(target);
          if (script) updateLibrary((current) => ({ ...current, entries: current.entries.map((entry) => entry.id === script.id ? {
            ...entry, samples: [...entry.samples, { id: genId(), name, input: turn.raw, expected: checkExpected ? expected : null, options }],
          } : entry) }));
          else work.saveTemplates([...work.templates, { ...newTemplate(turn.raw, options), name, category: "模拟 RP" }]);
          setSample(undefined);
        }}>保存样本</button>
      </div>
    </WorldBookDialog>}
  </div>;
}
