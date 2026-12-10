import { isRegexScript, normalizeRegexScript } from "../../sillytavern/regex";
import type { Preset } from "../../types/preset";
import { packagePresetRegex } from "../preset/presetRegex";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexScript, RegexTestOptions, RegexTestResult, RegexTestTarget } from "../../types/regex";
import { packageCharacterRegex, resolveRegexAssociations } from "./characterRegex";
import { regexSkippedReason } from "./regexTestEngine";

export interface WorkbenchScript {
  key: string;
  resourceId?: string;
  name: string;
  source: string;
  script?: RegexScript;
  error?: string;
}
export interface WorkbenchStep extends Omit<WorkbenchScript, "script"> {
  input: string;
  stage: RegexTestOptions["stage"];
  configuration?: Pick<RegexScript, "disabled" | "markdownOnly" | "promptOnly" | "placement" |
    "runOnEdit" | "substituteRegex" | "minDepth" | "maxDepth">;
  result?: RegexTestResult;
}
export interface WorkbenchRun {
  input: string;
  options: RegexTestOptions;
  source: string;
  player: string;
  ai: string;
  steps: WorkbenchStep[];
}
type RunRegex = (script: RegexScript, input: string, options: RegexTestOptions, timeoutMs: number,
  signal?: AbortSignal) => Promise<RegexTestResult>;

export function resolveWorkbenchTargets(
  library: RegexLibrary, cards: readonly CharacterCard[], targets: readonly RegexTestTarget[], presets: readonly Preset[] = [],
): WorkbenchScript[] {
  const groups = new Map(library.groups.map((group) => [group.id, group]));
  const byCard = new Map(cards.map((card) => [card.id, card]));
  const byPreset = new Map(presets.map((preset) => [preset.id, preset]));
  const result = new Map<string, WorkbenchScript>();
  for (const target of targets) {
    const key = target.kind + ":" + target.id;
    if (target.kind === "card" || target.kind === "preset") {
      const card = target.kind === "card" ? byCard.get(target.id) : undefined;
      const preset = target.kind === "preset" ? byPreset.get(target.id) : undefined;
      const entity = card ?? preset;
      const label = target.kind === "card" ? "角色卡" : "预设";
      if (!entity) {
        result.set(key, { key, name: target.id, source: label, error: label + "已不存在。" });
        continue;
      }
      const { value, rows } = card ? packageCharacterRegex(card, library) : packagePresetRegex(preset!, library);
      const scripts = Array.isArray(value) ? value : [];
      for (const [index, row] of rows.entries()) {
        const scriptKey = row.resourceId ? "script:" + row.resourceId : key + ":" + row.key;
        if (result.has(scriptKey)) continue;
        const data: unknown = scripts[index];
        const script = isRegexScript(data) ? normalizeRegexScript(data) : undefined;
        result.set(scriptKey, {
          key: scriptKey, resourceId: row.resourceId, name: row.name, script,
          source: entity.name + (row.original ? " · 原内嵌" : " · " + label + "关联"),
          error: script ? undefined : "内嵌脚本格式无效。",
        });
      }
      continue;
    }
    const group = target.kind === "group" ? groups.get(target.id) : undefined;
    if (target.kind === "group" && !group) {
      result.set(key, { key, name: target.id, source: "正则组", error: "正则组已不存在。" });
      continue;
    }
    const source = group ? "正则组 · " + group.name : "独立正则";
    for (const [id, resource] of resolveRegexAssociations(library, [{ kind: target.kind, id: target.id }])) {
      const scriptKey = "script:" + id;
      if (!result.has(scriptKey) || resource && !result.get(scriptKey)?.script) {
        result.set(scriptKey, {
          key: scriptKey, resourceId: id, source, name: resource?.script.scriptName || id,
          script: resource?.script, error: resource ? undefined : "正则已不存在。",
        });
      }
    }
  }
  return [...result.values()];
}

export async function runWorkbench(
  scripts: WorkbenchScript[], input: string, options: RegexTestOptions,
  runRegex: RunRegex, timeout: number, signal?: AbortSignal,
): Promise<WorkbenchRun> {
  if (options.depth !== null && !Number.isSafeInteger(options.depth)) throw new Error("模拟消息深度必须是整数或留空。");
  const steps: WorkbenchStep[] = [];
  async function layer(initial: string, stage: RegexTestOptions["stage"]) {
    let current = initial;
    for (const { script, ...entry } of scripts) {
      signal?.throwIfAborted();
      const step: WorkbenchStep = { ...entry, input: current, stage };
      try {
        if (script) {
          const { disabled, markdownOnly, promptOnly, placement, runOnEdit, substituteRegex, minDepth, maxDepth } = script;
          step.configuration = { disabled, markdownOnly, promptOnly, placement, runOnEdit, substituteRegex, minDepth, maxDepth };
          const stageOptions = { ...options, stage };
          const skipped = regexSkippedReason(script, current, stageOptions);
          step.result = skipped
            ? { output: current, matches: [], skipped, unresolvedMacros: [] }
            : await runRegex(script, current, stageOptions, timeout, signal);
          current = step.result.output;
        }
      } catch (reason) {
        signal?.throwIfAborted();
        step.error = reason instanceof Error ? reason.message : String(reason);
      }
      steps.push(step);
    }
    return current;
  }

  // Message changes are persisted by SillyTavern before its two stream-specific passes.
  const source = options.stage === "direct" ? await layer(input, "direct") : undefined;
  const message = await layer(input, "message");
  const player = await layer(message, "display");
  const ai = await layer(message, "prompt");
  const byStage = { message, display: player, prompt: ai, direct: source ?? input };
  return { input, options, source: byStage[options.stage], player, ai, steps };
}
