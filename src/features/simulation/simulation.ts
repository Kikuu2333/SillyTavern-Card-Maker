import type { ChatTurn } from "../../ai/chat";
import type { ContextPart } from "../../ai/contextBudget";
import { resourceNodeId } from "../../components/resourceTreeData";
import type { CharacterCard } from "../../types/character";
import type { Preset } from "../../types/preset";
import type { OutputProtocol } from "../../types/protocol";
import type { RegexLibrary, RegexTestOptions, RegexTestTarget } from "../../types/regex";
import type { WorldBook } from "../../types/worldbook";
import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";
import { protocolInstructions } from "../protocol/protocolFormat";
import { diagnoseProtocolRun, type ProtocolRunReport } from "../protocol/protocolTest";
import { defaultTestOptions } from "../regex/regexData";
import { runWorkbench, type WorkbenchRun, type WorkbenchScript } from "../regex/workbenchEngine";
import { indexWorldBook } from "../worldbook/folders";

export interface SimulationSelection {
  resources: string[];
  queue: RegexTestTarget[];
  profileId: string;
  model: string;
}

export interface SimulationEvaluation {
  run: WorkbenchRun;
  protocol?: ProtocolRunReport;
  references: string[];
}

export interface SimulationRequest {
  system: ContextPart[];
  messages: ChatTurn[];
  model: string;
}

export interface SimulationTurn {
  id: string;
  user: string;
  raw: string;
  editedRaw?: string;
  expectation?: string;
  marker?: string;
  expectedReplacement?: string;
  queue?: RegexTestTarget[];
  request?: SimulationRequest;
  evaluation: SimulationEvaluation;
}

export interface SimulationThread {
  id: string;
  name: string;
  selection: SimulationSelection;
  turns: SimulationTurn[];
}

export interface SimulationStore {
  activeId: string;
  threads: SimulationThread[];
}

export function newSimulation(selection: Partial<SimulationSelection> = {}): SimulationThread {
  return { id: genId(), name: "新模拟对话", selection: { resources: [], queue: [], profileId: "", model: "", ...selection }, turns: [] };
}

export function readSimulation(value: unknown): SimulationStore {
  const raw = asRecord(value);
  const threads = Array.isArray(raw.threads) ? raw.threads.flatMap((item): SimulationThread[] => {
    const { id, name, selection, turns } = asRecord(item);
    if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(turns)) return [];
    const saved = asRecord(selection);
    const list = (input: unknown) => Array.isArray(input) ? input.filter((key): key is string => typeof key === "string") : [];
    const queue = Array.isArray(saved.queue) ? saved.queue.flatMap((value): RegexTestTarget[] => {
      const { kind, id } = asRecord(value);
      return typeof id === "string" && (kind === "script" || kind === "group" || kind === "card" || kind === "preset") ? [{ kind, id }] : [];
    }) : [];
    return [{ id, name, turns: turns.filter((turn): turn is SimulationTurn => {
      const entry = asRecord(turn);
      return typeof entry.id === "string" && typeof entry.user === "string" && typeof entry.raw === "string" &&
        Array.isArray(asRecord(asRecord(entry.evaluation).run).steps);
    }), selection: {
      resources: list(saved.resources), queue, profileId: typeof saved.profileId === "string" ? saved.profileId : "",
      model: typeof saved.model === "string" ? saved.model : "",
    } }];
  }) : [];
  if (!threads.length) threads.push(newSimulation());
  return { threads, activeId: threads.some(({ id }) => id === raw.activeId) ? raw.activeId as string : threads[0].id };
}

export const simulationKey = resourceNodeId;
export const simulationTargetKey = ({ kind, id }: RegexTestTarget) => simulationKey(kind === "card" ? "cardQueue" : kind === "preset" ? "presetQueue" : kind, id);

export function simulationContext(selection: SimulationSelection, books: readonly WorldBook[], cards: readonly CharacterCard[],
  presets: readonly Preset[], protocols: readonly OutputProtocol[]) {
  const selected = new Set(selection.resources);
  const system: ContextPart[] = [{
    category: "system",
    text: "继续用户提供的模拟角色扮演剧情。遵守明确选用的设定与输出规则，直接给出这一轮角色回复。",
  }];
  const references: string[] = [];
  for (const book of books) {
    const index = indexWorldBook(book);
    const all = selected.has(simulationKey("book", book.id));
    const folders = book.folders.filter(({ id }) => selected.has(simulationKey("folder", book.id, id))).map(({ id }) => id);
    const entries = book.entries.filter(({ id }) => selected.has(simulationKey("entry", book.id, id))).map(({ id }) => id);
    if (!all && !folders.length && !entries.length) continue;
    for (const entry of all ? book.entries : index.resolveSelection(folders, entries)) {
      references.push(simulationKey("entry", book.id, entry.id));
      system.push({ category: "manual",
        text: "\n\n【世界书 · " + (book.name || "未命名世界书") + " / " + (entry.name || "未命名条目") + "】\n" + entry.content });
    }
  }
  for (const card of cards) {
    if (!selected.has(simulationKey("card", card.id))) continue;
    const fields = [
      ["姓名", card.name], ["设定", card.description], ["性格", card.personality], ["场景", card.scenario],
      ["角色指令", card.system_prompt], ["开场", card.first_mes], ["示例对话", card.mes_example],
      ["历史后的指令", card.post_history_instructions],
    ];
    system.push({ category: "manual", text: "\n\n【角色卡】\n" + fields.filter(([, text]) => text).map(([label, text]) => label + "：" + text).join("\n") });
  }
  for (const preset of presets) {
    if (!selected.has(simulationKey("preset", preset.id))) continue;
    const prompts = preset.prompts.filter(({ enabled, marker, content }) => enabled && !marker && content.trim());
    system.push({ category: "manual", text: "\n\n【预设 · " + preset.name + "】\n" +
      prompts.map(({ role, name, content }) => "[" + role + " · " + name + "]\n" + content).join("\n") });
  }
  const protocol = protocols.find(({ id }) => selected.has(simulationKey("protocol", id)));
  if (protocol) system.push({ category: "manual", text: "\n\n【选用的输出协议】\n" + protocolInstructions(protocol) });
  return { system, references, protocol };
}

function testOptions(placement: number, depth: number): RegexTestOptions {
  return { ...defaultTestOptions, stage: "display", placement, depth, isEdit: false };
}

type Runner = Parameters<typeof runWorkbench>[3];
export async function composeSimulationMessages(history: readonly SimulationTurn[], user: string, scripts: WorkbenchScript[],
  runRegex: Runner, signal?: AbortSignal) {
  const raw: ChatTurn[] = history.flatMap((turn) => [
    { role: "user", content: turn.user }, { role: "assistant", content: turn.editedRaw ?? turn.raw },
  ]);
  raw.push({ role: "user", content: user });
  const messages: ChatTurn[] = [];
  for (const [index, message] of raw.entries()) {
    const result = await runWorkbench(scripts, message.content,
      testOptions(message.role === "user" ? 1 : 2, raw.length - index - 1), runRegex, 1500, signal);
    const errors = result.steps.filter((step) => step.stage !== "display" && step.error);
    if (errors.length) throw new Error("准备模型消息时正则执行失败：" + errors.map(({ name, error }) => name + " · " + error).join("；"));
    messages.push({ role: message.role, content: result.ai });
  }
  return messages;
}

export async function evaluateSimulation(raw: string, scripts: WorkbenchScript[], library: RegexLibrary,
  protocol: OutputProtocol | undefined, references: string[], runRegex: Runner, depth = 0, signal?: AbortSignal): Promise<SimulationEvaluation> {
  const run = await runWorkbench(scripts, raw, testOptions(2, depth), runRegex, 1500, signal);
  return { run, references, protocol: protocol ? diagnoseProtocolRun(protocol, run, library, true, "valid") : undefined };
}

export interface SimulationEvidence {
  user: string;
  raw: string;
  testedText: string;
  expectation?: string;
  references: string[];
  queue: RegexTestTarget[];
  run: WorkbenchRun;
  protocol?: ProtocolRunReport;
}
