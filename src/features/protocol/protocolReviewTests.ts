import type { RegexProtocolBinding } from "../../types/protocol";
import { sampleResult } from "../regex/regexAiOperations";
import { defaultTestOptions } from "../regex/regexData";
import { runRegexTest } from "../regex/runRegexTest";
import { checkProtocolCaptures, checkProtocolOutput, protocolSample, protocolSampleKinds, type ProtocolSampleKind } from "./protocolFormat";
import { impacts, protocolContractChanged } from "./protocolRelations";
import type { ProtocolPlan } from "./protocolPlan";

export interface ReviewTest {
  name: string;
  pass: boolean;
  details: string[];
}

export function linkedResourcesToCheck(plan: ProtocolPlan) {
  const changed = plan.after.protocols.filter((item) => {
    const old = plan.before.protocols.find(({ id }) => id === item.id);
    return old && protocolContractChanged(old, item);
  });
  const related = impacts(plan.before, changed.map(({ id }) => ({ kind: "protocol", id })));
  const pendingEntries = related.entries.filter(({ id, bookId }) =>
    plan.after.books.find((book) => book.id === bookId)?.entries.some((entry) => entry.id === id) &&
    !plan.rows.some((row) => row.kind === "entry" && row.id === id && row.parentId === bookId &&
      row.changes.some(({ path }) => path === "content")));
  const pendingScripts = related.scripts.filter(({ id }) => plan.after.library.entries.some((script) => script.id === id) &&
    !plan.rows.some((row) => row.kind === "script" && row.id === id && row.changes.some(({ path }) => path === "script.findRegex")));
  return [
    ...pendingEntries.map(({ name }) => "请复核原条目正文 · " + name),
    ...pendingScripts.map(({ script }) => "请复核原查找表达式 · " + script.scriptName),
  ];
}

export async function runProtocolReviewTests(plan: ProtocolPlan, signal: AbortSignal): Promise<ReviewTest[]> {
  const scripts = impacts(plan.after, plan.rows).scripts;
  const results: ReviewTest[] = [];
  function add(name: string, details: string[]) {
    results.push({ name, details, pass: details.length === 0 });
  }

  for (const resource of scripts) {
    const label = resource.script.scriptName;
    async function check(binding: RegexProtocolBinding) {
      const protocol = plan.after.protocols.find(({ id }) => id === binding.protocolId);
      if (!protocol) {
        add(label, ["输出协议引用已失效。"]);
        return;
      }
      const cases: ProtocolSampleKind[] = ["normal", "malformed"];
      if (protocol.fields.some(({ required }) => required)) cases.push("missing");
      if (protocol.fields.some(({ aliases }) => aliases.length)) cases.push("alias");
      for (const kind of cases) {
        signal.throwIfAborted();
        const name = label + " / " + protocol.name + " / " + protocolSampleKinds[kind];
        try {
          const input = protocolSample(protocol, kind);
          const aliases = kind === "alias" && binding.acceptAliases !== false;
          const negative = kind === "malformed" || kind === "missing" || kind === "alias" && !aliases;
          const result = await runRegexTest(resource.script, input, defaultTestOptions, 1500, signal);
          const details = negative ? [
            ...(!checkProtocolOutput(protocol, input, aliases).issues.length ? ["反例仍符合协议。"] : []),
            ...(result.matches.length ? ["正则误匹配了反例。"] : []),
          ] : checkProtocolCaptures(protocol, input, result.matches, binding, aliases);
          add(name, details);
        } catch (error) {
          signal.throwIfAborted();
          add(name, [error instanceof Error ? error.message : String(error)]);
        }
      }
    }
    for (const binding of resource.protocolBindings ?? []) await check(binding);
    for (const sample of resource.samples) {
      signal.throwIfAborted();
      const name = label + " / " + sample.name;
      try {
        const result = await runRegexTest(resource.script, sample.input, sample.options, 1500, signal);
        const status = sampleResult(sample, result);
        add(name, status === "通过" ? [] : [status]);
      } catch (error) {
        signal.throwIfAborted();
        add(name, [error instanceof Error ? error.message : String(error)]);
      }
    }
  }
  return results;
}
