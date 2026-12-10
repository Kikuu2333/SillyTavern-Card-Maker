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
  if (!applicable) issues.push("在这种输出里没有运行能提取本协议字段的正则。请检查正则是否关联协议，以及高级设置中选的是哪种输出。");
  if (expected === "invalid") {
    if (!input.issues.length) issues.push("设定的是「格式有误」，实际原文符合协议。");
    if (matches) issues.push("正则仍识别了格式有误的原文。请核对查找规则是否允许了缺失或格式错误的内容。");
  } else {
    for (const field of protocol.fields) if (input.blocks.some(({ values }) => values.has(field.id)) && !mappings.has(field.id)) {
      issues.push("这套规则没有读出字段「" + field.displayName + "」的值。");
    }
  }
  return { protocol: protocol.name, inputIssues: input.issues, captureIssues: issues,
    verdict: !issues.length && (expected === "invalid" ? input.issues.length > 0 : !input.issues.length)
      ? expected === "invalid" ? "通过 · 已发现格式错误，正则也没有误认" : "通过 · 原文格式与正则提取的字段都符合协议"
      : "未通过 · 与设定的预期不同" };
}
