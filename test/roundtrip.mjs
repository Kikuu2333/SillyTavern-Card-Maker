import assert from "node:assert";
import { parseCharacterCard, buildCharacterCardJson } from "./character.mjs";
import { parseWorldBook, buildWorldBookJson } from "./worldbook.mjs";
import { parsePreset, buildPresetJson } from "./preset.mjs";

// 1. V1 平铺导入
const v1 =
  '{"name":"A","description":"D","personality":"P","scenario":"S","first_mes":"F","mes_example":"M"}';
const c1 = parseCharacterCard(v1);
assert.equal(c1.name, "A");
assert.equal(c1.mes_example, "M");

// 2. V2 + 未知字段 + extensions 保留
const v2 = JSON.stringify({
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "B",
    description: "D2",
    nickname: "NB",
    tags: ["x", "y"],
    alternate_greetings: ["g1"],
    extensions: { foo: 1 },
    character_book: { entries: [{ keys: ["k"], content: "c" }] },
  },
});
const c2 = parseCharacterCard(v2);
assert.equal(c2.name, "B");
assert.equal(c2.extra.nickname, "NB");
assert.deepEqual(c2.extra.character_book.entries, [{ keys: ["k"], content: "c" }]);
assert.deepEqual(c2.extensions, { foo: 1 });

// 3. 根级副本兜底（data 缺 personality，根级有）
const mixed = JSON.stringify({
  spec: "chara_card_v2",
  personality: "from-root",
  data: { name: "C", description: "" },
});
const c3 = parseCharacterCard(mixed);
assert.equal(c3.name, "C");
assert.equal(c3.personality, "from-root");

// 4. 导出：V2 双写 + 未知字段写回 + 空项清理
const c4 = parseCharacterCard(v2);
c4.tags = ["x", "", "  ", "y"];
c4.alternate_greetings = ["g1", "", "  "];
const out = buildCharacterCardJson(c4);
assert.equal(out.spec, "chara_card_v2");
assert.equal(out.spec_version, "2.0");
assert.equal(out.name, "B"); // 根级平铺副本
assert.equal(out.data.name, "B");
assert.equal(out.data.nickname, "NB"); // 未知字段写回 data
assert.deepEqual(out.tags, ["x", "y"]); // 空项清理
assert.deepEqual(out.data.alternate_greetings, ["g1"]);
assert.deepEqual(out.data.extensions, { foo: 1 });
assert.deepEqual(out.data.character_book.entries, [{ keys: ["k"], content: "c" }]);

// 5. code fence 容错
const c5 = parseCharacterCard("```json\n" + v1 + "\n```");
assert.equal(c5.name, "A");

// 6. 非法 JSON 抛错
assert.throws(() => parseCharacterCard("这不是JSON"));

// 7. 世界书导入：对象形式 entries + disable 反向 + 未知字段保留
const wbJson = JSON.stringify({
  name: "WB",
  entries: {
    "0": { uid: 0, name: "A", key: ["a", "b"], content: "c1", disable: false, order: 100, constant: false, position: 0 },
    "1": { name: "B", keys: ["x"], content: "c2", disable: true, custom_field: 123 },
  },
});
const wb = parseWorldBook(wbJson);
assert.equal(wb.entries.length, 2);
assert.deepEqual(wb.entries[0].keys, ["a", "b"]);
assert.equal(wb.entries[0].enabled, true);
assert.equal(wb.entries[1].enabled, false);
assert.equal(wb.entries[1].extra.custom_field, 123);

// 8. 世界书导入：数组形式 + 顶层即数组
assert.equal(parseWorldBook(JSON.stringify({ entries: [{ keys: ["k"], content: "x" }] })).entries.length, 1);
assert.equal(parseWorldBook(JSON.stringify([{ keys: ["k2"], content: "y" }])).entries.length, 1);

// 9. 世界书导出：ST 字段名 + extra 写回
const wbOut = buildWorldBookJson(wb);
assert.ok(Array.isArray(wbOut.entries["0"].key));
assert.equal(wbOut.entries["0"].disable, false);
assert.equal(wbOut.entries["1"].disable, true);
assert.equal(wbOut.entries["1"].custom_field, 123);

// 10. 预设导入：prompt_order 排序 + 启用 + marker + 未知字段保留
const presetJson = JSON.stringify({
  chat_completion_source: "openai",
  temperature: 0.8,
  top_p: 0.9,
  max_tokens: 1024,
  prompts: [
    { name: "Chat History", identifier: "chatHistory", marker: true, content: "" },
    { name: "Main", identifier: "main", role: "system", content: "M", system_prompt: true },
    { name: "Style", identifier: "style", role: "system", content: "S", injection_position: 1 },
  ],
  prompt_order: [
    {
      character_id: 100000,
      order: [
        { identifier: "main", enabled: true },
        { identifier: "chatHistory", enabled: true },
        { identifier: "style", enabled: false },
      ],
    },
  ],
});
const ps = parsePreset(presetJson);
assert.equal(ps.prompts.length, 3);
assert.equal(ps.prompts[0].name, "Main"); // 按 order 排序
assert.equal(ps.prompts[2].enabled, false);
assert.equal(ps.prompts[1].marker, true);
assert.equal(ps.extra.chat_completion_source, "openai");
assert.equal(ps.prompts[0].extra.system_prompt, true);

// 11. 预设导出：prompts + prompt_order + 参数 + extra 写回
const psOut = buildPresetJson(ps);
assert.equal(psOut.chat_completion_source, "openai");
assert.equal(psOut.temperature, 0.8);
assert.equal(psOut.prompts.length, 3);
assert.equal(psOut.prompt_order[0].order.length, 3);
assert.equal(psOut.prompt_order[0].order[1].identifier, "chatHistory");
assert.equal(psOut.prompts[2].injection_position, 1); // 未知字段写回

console.log("ALL PASS ✔");
