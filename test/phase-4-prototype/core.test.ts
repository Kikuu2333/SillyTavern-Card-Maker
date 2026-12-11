import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { planRegexOperations } from "../../src/features/regex/regexAiOperations";
import { createRegexResource, defaultTestOptions } from "../../src/features/regex/regexData";
import { testRegex } from "../../src/features/regex/regexTestEngine";
import { runWorkbench } from "../../src/features/regex/workbenchEngine";
import { newRegexScript, readRegexJson, regexJson } from "../../src/sillytavern/regex";

const hash = (text: string) => createHash("sha256").update(text, "utf16le").digest("hex");
const timings = (samples: number[]) => Object.fromEntries(
  [0, 0.5, 0.9, 1].map((p) => [String(p), Number(samples.toSorted((a, b) => a - b)[Math.ceil(p * (samples.length - 1))].toFixed(3))]),
);

test("existing literal patch planner preserves the full large source and rejects stale or ambiguous anchors", () => {
  const anchor = ".accent{color:#123456}";
  const replacement = ".accent{color:#abcdef}";
  const body = "<p>四十万🙂字符</p>\r\n".repeat(25_000) + anchor + "\r\n<p>末尾</p>";
  const source = createRegexResource({ ...newRegexScript(), findRegex: "/x/g", replaceString: body });
  const library = { entries: [source], folders: [], groups: [] };
  const operation = { op: "patch_text", id: source.id, field: "replaceString", before: anchor, after: replacement };
  const start = body.indexOf(anchor);
  const target = { id: source.id, scope: "selection" as const,
    selection: { resourceId: source.id, field: "replaceString" as const, start, end: start + anchor.length, text: anchor } };
  const searchMs = [], planMs = [], jsonMs = [];
  let patched = "";
  for (let run = 0; run < 31; run++) {
    const began = performance.now();
    assert.equal(body.indexOf(anchor), start);
    const searched = performance.now();
    const plan = planRegexOperations({ operations: [operation] }, library, target);
    assert.equal(plan.invalid, false);
    patched = plan.after.entries[0].script.replaceString;
    const planned = performance.now();
    assert.equal(readRegexJson(regexJson([plan.after.entries[0].script]))[0].replaceString, patched);
    if (run > 0) {
      searchMs.push(searched - began);
      planMs.push(planned - searched);
      jsonMs.push(performance.now() - planned);
    }
  }
  assert.equal(hash(patched), hash(body.slice(0, start) + replacement + body.slice(start + anchor.length)));
  assert.equal(source.script.replaceString, body);
  for (const modified of [anchor + body, body.replace(anchor, ".accent{color:#000000}")]) {
    const stale = { ...library, entries: [{ ...source, script: { ...source.script, replaceString: modified } }] };
    assert.equal(planRegexOperations({ operations: [operation] }, stale, target).invalid, true);
  }
  const duplicate = { ...library, entries: [{ ...source, script: { ...source.script, replaceString: body + anchor } }] };
  assert.equal(planRegexOperations({ operations: [operation] }, duplicate, { id: source.id, scope: "replaceString" }).invalid, true);
  assert.throws(() => JSON.parse('{"operations":[{"op":"patch_text"'), SyntaxError);
  console.log(JSON.stringify({ utf16: body.length, utf8: Buffer.byteLength(body), runs: 30, searchMs: timings(searchMs), planMs: timings(planMs), jsonMs: timings(jsonMs) }));
});

test("guarded capture carrier survives both named and numeric captures, complex text, and standard JSON", () => {
  const value = { title: '原文 "$1" \u0000 \\ ` ``` & <样本> {{user}}', missing: null };
  const carrier = Buffer.from(JSON.stringify(value)).toString("base64url");
  const script = { ...newRegexScript(), findRegex: "/^CARD:(?<payload>[A-Za-z0-9_-]{1,2048})$/u",
    replaceString: '<p hidden data-payload="$1">$<payload></p><script>const literal = "\\u00241";</script>' };
  const [portable] = readRegexJson(regexJson([script]));
  const success = testRegex(portable, "CARD:" + carrier, defaultTestOptions);
  assert.equal(success.matches.length, 1);
  assert.equal(success.output, '<p hidden data-payload="' + carrier + '">' + carrier + '</p><script>const literal = "\\u00241";</script>');
  assert.deepEqual(JSON.parse(Buffer.from(success.matches[0].named.payload!, "base64url").toString()), value);
  assert.equal(testRegex(portable, 'CARD:plain"<p>fixture</p>', defaultTestOptions).matches.length, 0);

  const rawText = { ...portable, findRegex: "/^TEXT:(.+)$/u", replaceString: "<p>$1</p>" };
  const raw = testRegex(rawText, "TEXT:<em>样本</em>{{user}}", { ...defaultTestOptions, macros: { user: "角色" } });
  assert.equal(raw.output, "<p><em>样本</em>角色</p>");
  const literal = testRegex({ ...portable, replaceString: "$$1|{{match}}|$<payload>" }, "CARD:abc", defaultTestOptions);
  assert.equal(literal.output, "$abc|CARD:abc|abc");
  assert.equal(/\x60{3}/.test(value.title), true);
});

test("greeting remains readable in the Workbench model branch and the fence rewrite is equivalent", async () => {
  const greeting = "请从长桥或侧门进入。手动发送「长桥」或「侧门」。";
  const fence = String.fromCharCode(96).repeat(3);
  const sample = ["示例", fence, fence.slice(0, 2), fence + fence].join(" ");
  assert.deepEqual([...sample.matchAll(new RegExp(fence, "g"))].map((match) => match.index),
    [...sample.matchAll(/[`]{3}/g)].map((match) => match.index));
  const replacement = fence + 'html\n<section>开场</section>\n' + fence;
  const displayScript = {
    ...newRegexScript(), findRegex: "^" + greeting + "$", replaceString: replacement, markdownOnly: true, placement: [2],
  };
  const results = await runWorkbench([{ key: "greeting", name: "greeting", source: "fixture", script: displayScript }],
    greeting, { ...defaultTestOptions, stage: "display", placement: 2 },
    async (script, input, options) => testRegex(script, input, options), 1500);
  assert.equal(results.player, replacement);
  assert.equal(results.ai, greeting);
});
