import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  buildAuthoringContext, buildWorldBookPrecisionContext, DEFAULT_LINK_INJECTION, normalizeLinkInjection,
} from "./tmp-ai-authoringContext.mjs";
import { chatStream, prepareChatRequest } from "./tmp-ai-chat.mjs";
import { listProfileModels, testProfileConnection } from "./tmp-ai-provider.mjs";
import { classifyRequestMessages, createAttachmentMessage } from "./tmp-ai-messageContent.mjs";
import { formatWorkspaceContext } from "./tmp-ai-workspaceFiles.mjs";
import {
  EMPTY_BOOK_SELECTION, normalizeWorldBookReferences, resolveWorldBookReferences,
  toggleReferenceEntry, toggleReferenceFolder, countSelectedByFolder,
} from "./tmp-ai-worldBookReferences.mjs";
import { indexWorldBook, moveEntries, moveFolder, renameFolder, deleteFolder } from "./tmp-ai-folders.mjs";
import { worldBookToJsonText } from "./tmp-ai-worldbook.mjs";

const profile = (type = "openai", patch = {}) => ({
  type, baseUrl: "https://example.invalid", apiKey: "fixture-key", temperature: null, maxTokens: 256,
  contextTokens: 128000, ...patch,
});
const entry = (id, content, folderId = null) => ({
  id, name: `name-${id}`, folderId, content, keys: ["primary"], secondaryKeys: ["secondary"],
  enabled: false, selective: true, constant: false, order: 100, position: "before", extra: { secret: "EXCLUDED" },
});
const folder = (id, parentId = null) => ({ id, parentId, name: id });
const makeBook = (id, entries, folders = []) => ({ id, name: `book-${id}`, entries, folders });
const long = "世界条目正文".repeat(450) + "FULL_END";
const books = [
  makeBook("a", Array.from({ length: 40 }, (_, i) => entry(`id-${i}`, `A${i}-${long}`, i < 10 ? "parent" : i < 20 ? "child" : null)),
    [folder("parent"), folder("child", "parent"), folder("outer")]),
  makeBook("b", [entry("id-0", "B-SAME-ID"), entry("id-1", "B-SAME-ID")]),
];
const sources = (patch = {}) => ({
  books, cards: [], presets: [], links: [], injection: DEFAULT_LINK_INJECTION, skills: [], workspace: "", ...patch,
});
const linkedBook = { kind: "worldbook", id: "a" };
const manual = (scopes) => ({ mode: "manual", scopes });
const scope = (patch) => ({ ...EMPTY_BOOK_SELECTION, ...patch });
const plan = (system, type, messages = [{ role: "user", content: "ASK" }]) =>
  prepareChatRequest({ profile: profile(type), model: "fixture", system, messages });
const bodyOf = (request) => JSON.parse(request.init.body);
const systemOf = (body) => body.system ?? body.systemInstruction?.parts[0].text ?? body.messages[0].content;
const userOf = (body) => body.contents?.at(-1).parts[0].text ?? body.messages.at(-1).content;
const count = (text, needle) => text.split(needle).length - 1;

test("实际载荷：联动世界书完整模式超过旧条数和字符限制，旧配置继续生效", () => {
  for (const type of ["openai", "anthropic", "gemini"]) {
    const full = buildAuthoringContext(sources({
      links: [linkedBook], injection: normalizeLinkInjection({ worldbook: { mode: "full" } }),
    }));
    const payload = systemOf(bodyOf(plan(full, type)));
    assert.equal(count(payload, "FULL_END"), 40);
    assert.match(payload, /name-id-39/);
    assert.match(payload, /secondary/);
    assert.doesNotMatch(payload, /EXCLUDED/);
    const previous = systemOf(bodyOf(plan(buildAuthoringContext(sources({ links: [linkedBook] })), type)));
    assert.equal(count(previous, '"content":'), 15);
    assert.doesNotMatch(previous, /FULL_END|name-id-39/);
  }
});

test("角色描述、性格、预设条数和正文分别限制，完整模式排除图片、标记和元数据", () => {
  const dataset = sources({
    cards: [{ id: "c", name: "角色", description: "DESCRIP-END", personality: "PERSONAL-END",
      scenario: "SCENARIO", first_mes: "FIRST", mes_example: "EXAMPLE", alternate_greetings: ["ALTERNATE"],
      system_prompt: "SETTING", post_history_instructions: "INSTRUCTIONS", extra: { avatar: "IMAGE_DATA" } }],
    presets: [{ id: "p", name: "预设", prompts: [
      { name: "P1", role: "system", content: "PROMPT-END" }, { name: "P2", role: "user", content: "SECOND" },
      { marker: true, name: "MARKER", content: "IGNORE" },
    ] }],
    links: [linkedBook, { kind: "character", id: "c" }, { kind: "preset", id: "p" }],
  });
  const injection = normalizeLinkInjection({
    worldbook: { mode: "off" },
    character: { mode: "custom", description: 3, personality: 6 },
    preset: { mode: "custom", count: 1, length: 7 },
  });
  const custom = systemOf(bodyOf(plan(buildAuthoringContext({ ...dataset, injection }))));
  assert.match(custom, /"description":"DES","personality":"PERSON"/);
  assert.match(custom, /"content":"PROMPT-"/);
  assert.doesNotMatch(custom, /book-a|SECOND|SCENARIO/);
  for (const mode of ["full", "off"]) {
    const config = normalizeLinkInjection({ worldbook: { mode }, character: { mode }, preset: { mode } });
    const payload = systemOf(bodyOf(plan(buildAuthoringContext({ ...dataset, injection: config }))));
    if (mode === "off") assert.equal(payload, "");
    else {
      assert.match(payload, /DESCRIP-END.*PERSONAL-END.*SCENARIO.*ALTERNATE/);
      assert.match(payload, /PROMPT-END/);
      assert.match(payload, /SECOND/);
      assert.doesNotMatch(payload, /IMAGE_DATA|MARKER|EXCLUDED/);
    }
  }
});

test("父子文件夹、单条、整本与联动合并，保留跨书同 ID 和相同正文", () => {
  const selection = manual({
    a: scope({ folders: ["parent", "child"], entries: ["id-0", "id-25"] }),
    b: scope({ entries: ["id-0", "id-1"] }),
  });
  const parts = buildAuthoringContext(sources({ links: [linkedBook, linkedBook] }), { manual: selection });
  const payload = systemOf(bodyOf(plan(parts)));
  assert.equal(count(payload, "FULL_END"), 21);
  assert.equal(count(payload, "B-SAME-ID"), 2);
  assert.equal(count(payload, '"name":"name-id-0"'), 2);
  assert.equal(count(payload, "A25-"), 1);
  assert.ok(!parts.some((part) => part.category === "linked"));
  const whole = buildAuthoringContext(sources({ links: [linkedBook] }), {
    manual: { mode: "full", wholeBookId: "a", scopes: {} },
  });
  assert.equal(count(systemOf(bodyOf(plan(whole))), "FULL_END"), 40);
});

test("普通世界书编辑中手选表单条目原地提供一次全文，外部条目标明仅供参考", () => {
  const payload = systemOf(bodyOf(plan(buildAuthoringContext(sources(), {
    editable: books[0],
    manual: manual({ a: scope({ entries: ["id-1"] }), b: scope({ entries: ["id-0"] }) }),
  }))));
  assert.equal(count(payload, "A1-"), 1);
  assert.equal(count(payload, "FULL_END"), 1);
  assert.match(payload, /"id":"id-1".*A1-.*FULL_END/);
  assert.match(payload, /book-b（仅供参考）/);
});

test("精准修改全量目标和各模式使用同一参考构造，排除目标但保留跨书同 ID", () => {
  const target = books[0].entries[0];
  const selection = manual({ a: scope({ folders: ["child"], entries: [target.id] }), b: scope({ entries: [target.id] }) });
  for (const [mode, referenceCount] of [["full", 39], ["custom", 4], ["manual", 11], ["off", 0]]) {
    const env = sources();
    const context = buildWorldBookPrecisionContext(env, books[0], target, { mode, count: 4, length: 11, selection }, "EDIT");
    const request = plan(context.system, "anthropic", context.messages);
    const body = bodyOf(request);
    assert.ok(userOf(body).includes(target.content));
    assert.match(userOf(body), /精准修改目标/);
    assert.match(userOf(body), /EDIT/);
    assert.doesNotMatch(systemOf(body), /A0-/);
    assert.equal(count(systemOf(body), '\n{"name":'), referenceCount);
    assert.equal(request.budget.categories.some(({ category }) => category === "precision"), mode !== "off");
    if (mode === "manual") {
      assert.match(systemOf(body), /A19-.*FULL_END/);
      assert.match(systemOf(body), /B-SAME-ID/);
    }
    if (mode === "custom") assert.doesNotMatch(systemOf(body), /FULL_END/);
  }
  const overlapping = buildWorldBookPrecisionContext(sources({ links: [linkedBook] }), books[0], target, {
    mode: "manual", count: 4, length: 11, selection,
  }, "EDIT");
  const payload = systemOf(bodyOf(plan(overlapping.system, "gemini", overlapping.messages)));
  assert.equal(count(payload, "A12-"), 1);
  assert.match(payload, /A12-.*FULL_END/);
  assert.doesNotMatch(payload, /A0-/);
});

test("基于稳定 ID 恢复引用及排除项，移动、改名、删除、禁用和导出相互独立", () => {
  const book = books[0];
  const index = indexWorldBook(book);
  const before = worldBookToJsonText(book);
  let current = toggleReferenceFolder(index, scope({ entries: ["id-25"] }), "parent", true);
  current = toggleReferenceFolder(index, current, "child", true);
  current = toggleReferenceEntry(current, "id-1", false);
  const saved = JSON.parse(JSON.stringify({
    id: "chat-1", messages: [{ role: "user", content: "legacy context" }],
    worldBookReferences: { '["a"]': manual({ a: current }) },
  }));
  const restored = normalizeWorldBookReferences(saved.worldBookReferences['["a"]']);
  assert.equal(saved.messages[0].content, "legacy context");
  const initial = resolveWorldBookReferences([book], restored)[0].entries;
  assert.equal(initial.length, 20);
  assert.equal(countSelectedByFolder(index, initial).get("parent"), 19);
  assert.ok(initial.every(({ enabled }) => !enabled));
  assert.equal(worldBookToJsonText(book), before);
  const moved = moveEntries(moveFolder(renameFolder(book, "child", "新名字"), "child", "outer"), new Set(["id-25"]), "outer");
  const revised = { ...moved, entries: moved.entries.map((item) => item.id === "id-25" ? { ...item, name: "已重命名", content: "最新正文" } : item) };
  const afterMove = resolveWorldBookReferences([revised], restored)[0].entries;
  assert.equal(afterMove.find(({ id }) => id === "id-25").content, "最新正文");
  assert.ok(afterMove.some(({ id }) => id === "id-19"));
  const removed = deleteFolder(revised, "child", "recursive");
  const afterDelete = resolveWorldBookReferences([{ ...removed, entries: removed.entries.filter(({ id }) => id !== "id-25") }], restored);
  assert.equal(afterDelete[0].entries.length, 9);
  assert.deepEqual(resolveWorldBookReferences([books[1]], restored), []);
  assert.equal(normalizeWorldBookReferences(undefined).mode, "off");
});

test("按实际载荷分类，估算总数无重复，附件与工作区原文完整，保留历史文本", () => {
  const attachment = "附件".repeat(250001) + "ATTACH_END";
  const workspace = formatWorkspaceContext([{ relativePath: "深层/资料.txt", text: "工作区".repeat(150001) + "WORK_END" }]);
  const extras = buildAuthoringContext(sources({
    workspace, skills: [{ name: "测试", content: "SKILL_END" }],
    links: [{ kind: "worldbook", id: "b" }],
  }), { manual: manual({ a: scope({ entries: ["id-1"] }) }) });
  const messages = classifyRequestMessages([
    { role: "user", content: "原历史包含 A1-，可以保留。" },
    createAttachmentMessage("file", "长文", attachment),
    { role: "user", content: "CURRENT" },
  ], 2);
  const system = [{ category: "system", text: "BASE" }, ...extras];
  for (const type of ["openai", "anthropic", "gemini"]) {
    const prepared = plan(system, type, messages);
    const body = bodyOf(prepared);
    const { budget } = prepared;
    const keys = budget.categories.map(({ category }) => category);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(new Set(keys), new Set(["system", "workspace", "skill", "attachment", "linked", "manual", "history", "input", "other"]));
    assert.equal(budget.input, budget.categories.reduce((total, item) => total + item.tokens, 0));
    assert.equal(budget.outputReserve, 256);
    assert.equal(budget.excess, budget.input + budget.outputReserve - budget.window);
    assert.equal(body.generationConfig?.maxOutputTokens ?? body.max_tokens, 256);
    assert.ok(systemOf(body).includes(workspace));
    const turns = body.contents?.map(({ parts }) => parts[0].text) ?? body.messages.map(({ content }) => content);
    assert.ok(turns.some((text) => text.endsWith(attachment)));
    assert.ok(turns.includes("原历史包含 A1-，可以保留。"));
  }
  const thinking = prepareChatRequest({ profile: profile("anthropic"), model: "fixture", system, messages, effort: "high" });
  assert.equal(thinking.budget.outputReserve, bodyOf(thinking).max_tokens);
});

test("超限实际发送入口可取消和确认，未超限无弹窗，API 错误及流式 usage 正确显示", async (t) => {
  const calls = [];
  const warnings = [];
  let approve = false;
  let rejectFromApi = false;
  globalThis.window = {
    confirm(message) { warnings.push(message); return approve; },
    async fetch(_url, init) {
      calls.push(init.body);
      if (rejectFromApi) {
        return new Response(JSON.stringify({ error: { code: "context_length_exceeded", message: "Model maximum context length is 10 tokens." } }), { status: 400 });
      }
      return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: {"usage":{"prompt_tokens":20,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":4}}}', {
        headers: { "content-type": "text/event-stream" },
      });
    },
  };
  t.after(() => { delete globalThis.window; });
  const options = { profile: profile("openai", { contextTokens: 250 }), model: "fixture", system: "A",
    messages: [{ role: "user", content: [{ category: "manual", text: long }] }], onDelta() {} };
  await assert.rejects(chatStream(options), { name: "ContextSendCancelled" });
  assert.equal(calls.length, 0);
  for (const label of ["模型上下文容量", "预计输入占用", "输出预留", "预计超出", "手动世界书参考"]) assert.ok(warnings[0].includes(label));
  approve = true;
  const response = await chatStream(options);
  assert.equal(userOf(JSON.parse(calls[0])), long);
  assert.deepEqual(response.usage, { prompt: 20, completion: 5, cached: 4 });
  rejectFromApi = true;
  await assert.rejects(chatStream({ ...options, profile: profile() }), /API 拒绝了请求.*Model maximum context length/);
  assert.equal(warnings.length, 2);
});

test("Anthropic 读取与写入缓存计入实际输入，最终 SSE 输出保留完整 usage", async (t) => {
  globalThis.window = {
    async fetch() {
      const events = [
        { type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 30, cache_creation_input_tokens: 12 } } },
        { type: "content_block_delta", delta: { text: "true" } },
        { type: "message_delta", usage: { output_tokens: 7 } },
      ];
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  };
  t.after(() => { delete globalThis.window; });
  const response = await chatStream({ profile: profile("anthropic"), model: "fixture", system: "S",
    messages: [{ role: "user", content: "I" }], onDelta() {} });
  assert.deepEqual(response.usage, { prompt: 52, cached: 30, cacheWrite: 12, completion: 7 });
});

test("兼容端点明确拒绝 stream_options 时只去掉 usage 参数重试", async (t) => {
  const bodies = [];
  globalThis.window = {
    async fetch(_url, init) {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (body.stream_options) {
        return new Response(JSON.stringify({ error: { message: "Unsupported parameter: stream_options" } }), { status: 400 });
      }
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    },
  };
  t.after(() => { delete globalThis.window; });
  const response = await chatStream({ profile: profile(), model: "fixture", system: "S",
    messages: [{ role: "user", content: "I" }], onDelta() {} });
  assert.equal(response.text, "OK");
  assert.equal(bodies.length, 2);
  const { stream_options, ...original } = bodies[0];
  assert.deepEqual(stream_options, { include_usage: true });
  assert.deepEqual(bodies[1], original);
});

test("所选模型的窗口覆盖共用默认值，普通发送和精准修改共享预留与取消检查", async (t) => {
  const checked = [];
  const sent = [];
  globalThis.window = {
    confirm(message) { checked.push(message); return checked.length > 2; },
    async fetch(_url, init) {
      sent.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    },
  };
  t.after(() => { delete globalThis.window; });
  const configuration = profile("openai", { contextTokens: 128000, maxTokens: 128, modelContextTokens: { small: 512 } });
  const ordinary = { profile: configuration, model: "small", system: "普通聊天",
    messages: [{ role: "user", content: long }], onDelta() {} };
  const precision = { ...ordinary, ...buildWorldBookPrecisionContext(sources(), books[0], books[0].entries[0], {
    mode: "off",
  }, "只修正文") };
  for (const request of [ordinary, precision]) {
    assert.equal(prepareChatRequest(request).budget.window, 512);
    assert.equal(prepareChatRequest(request).budget.outputReserve, 128);
    assert.equal(prepareChatRequest({ ...request, model: "other" }).budget.window, 128000);
    await assert.rejects(chatStream(request), { name: "ContextSendCancelled" });
  }
  assert.equal(sent.length, 0);
  for (const request of [ordinary, precision]) {
    await chatStream(request);
    assert.equal(sent.at(-1).max_tokens, 128);
    assert.deepEqual(sent.at(-1).messages, bodyOf(prepareChatRequest(request)).messages);
  }
  assert.equal(checked.length, 4);
});

test("无密钥本地 HTTP 模拟：模型列表、手动模型、可选参数重试和流式响应", async (t) => {
  const calls = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const bytes of request) body += bytes;
    const data = body ? JSON.parse(body) : undefined;
    calls.push({ path: request.url, auth: request.headers.authorization, data });
    if (request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "local" }, { id: "local" }] }));
    } else if (request.url !== "/v1/chat/completions") {
      response.writeHead(404).end("wrong path");
    } else if (data.stream_options || data.reasoning_effort) {
      const rejected = data.stream_options ? "stream_options" : "reasoning_effort";
      response.writeHead(422).end(JSON.stringify({ error: { message: "Unsupported field " + rejected } }));
    } else if (data.stream) {
      response.writeHead(200, { "content-type": "text/plain" });
      response.write('data: {"choices":[{"delta":{"content":"本地"}}]}\r\n\r\n');
      response.end('data: {"choices":[{"delta":{"content":"正常"}}]}\r\n\r\ndata: [DONE]\r\n\r\n');
    } else {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); delete globalThis.window; });
  globalThis.window = { fetch: globalThis.fetch, confirm: () => true };
  const baseUrl = "  http://127.0.0.1:" + server.address().port + "/  ";
  const local = profile("openai", { baseUrl, apiKey: "  ", models: ["manual-model"] });
  assert.deepEqual(await listProfileModels(local), ["local"]);
  assert.ok(await testProfileConnection(local) >= 0);

  const options = { profile: { ...local, baseUrl: baseUrl.trim() + "v1/chat/completions" }, model: "manual-model",
    system: "系统", messages: [{ role: "user", content: "输入" }], effort: "high", onDelta() {} };
  assert.equal((await chatStream(options)).text, "本地正常");
  assert.equal(calls.length, 5);
  assert.ok(calls.every(({ auth }) => auth === undefined));
  assert.ok(calls.slice(1).every(({ path, data }) => path === "/v1/chat/completions" && data.model === "manual-model"));
  assert.equal(calls[2].data.reasoning_effort, "high");
  assert.equal(calls[3].data.reasoning_effort, "high");
  assert.equal(calls[4].data.reasoning_effort, undefined);
  assert.equal(prepareChatRequest({ ...options, profile: { ...local, baseUrl: "localhost:11434" } }).url,
    "http://localhost:11434/v1/chat/completions");
  assert.equal(prepareChatRequest({ ...options, profile: { ...local, baseUrl: "https://lan.example:8443/api/v1/" } }).url,
    "https://lan.example:8443/api/v1/chat/completions");
  await assert.rejects(chatStream({ ...options, profile: { ...local, baseUrl: "file:///v1" } }), /HTTP 或 HTTPS/);
  assert.equal(calls.length, 5);
});
