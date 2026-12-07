import type { OutputProtocol } from "../../types/protocol";
import type { RegexLibrary } from "../../types/regex";
import type { WorkbenchRun } from "../regex/workbenchEngine";
import { checkProtocolCaptures, checkProtocolOutput } from "./protocolFormat";

export type ProtocolExpectation = "valid" | "invalid";

export interface ProtocolRunReport {
  protocol: string;
  inputIssues: string[];
  captureIssues: string[];
  verdict: string;
}

export function diagnoseProtocolRun(
  protocol: OutputProtocol, run: WorkbenchRun, library: RegexLibrary, aliases: boolean, expected: ProtocolExpectation,
): ProtocolRunReport {
  const input = checkProtocolOutput(protocol, run.input, aliases);
  const issues: string[] = [];
  const mappings = new Set<string>();
  let applicable = 0;
  let matches = 0;
  for (const step of run.steps) {
    if (step.stage !== run.options.stage || !step.resourceId) continue;
    const binding = library.entries.find(({ id }) => id === step.resourceId)?.protocolBindings
      ?.find(({ protocolId }) => protocolId === protocol.id);
    if (!binding) continue;
    if (step.error) issues.push(step.name + "：" + step.error);
    if (!step.result || step.result.skipped) continue;
    applicable++;
    matches += step.result.matches.length;
    if (expected === "invalid" && input.issues.length && !step.result.matches.length) continue;
    const diagnostics = checkProtocolCaptures(protocol, step.input, step.result.matches, binding, aliases);
    issues.push(...diagnostics.map((error) => step.name + "：" + error));
    if (!diagnostics.length) for (const { fieldId } of binding.captures) mappings.add(fieldId);
  }
  if (!applicable) issues.push("该处理层没有执行具备此协议捕获映射的正则。");
  if (expected === "invalid") {
    if (!input.issues.length) issues.push("预期为无效原文，但原文符合协议。");
    if (matches) issues.push("正则仍识别了无效原文，请核对格式约束和捕获策略。");
  } else {
    for (const field of protocol.fields) if (input.blocks.some(({ values }) => values.has(field.id)) && !mappings.has(field.id)) {
      issues.push("此方案没有验证字段「" + field.displayName + "」的捕获值。");
    }
  }
  return { protocol: protocol.name, inputIssues: input.issues, captureIssues: issues,
    verdict: !issues.length && (expected === "invalid" ? input.issues.length > 0 : !input.issues.length)
      ? expected === "invalid" ? "通过 · 检出无效原文且正则未误匹配" : "通过 · 原文和捕获符合协议"
      : "失败 · 与协议测试预期不同" };
}
