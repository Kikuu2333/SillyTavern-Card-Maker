import { planProtocolOperations, resourceKey } from "../src/features/protocol/protocolPlan";
import { createStatusPlan, fixtureBook, fixtureCard, fixtureEntry, fixtureScript, hiddenCard } from "./protocol-fixtures";

const storageKey = "stcm.workspace";
const workspace = () => JSON.parse(localStorage.getItem(storageKey) ?? "{}");
const visible = (element: HTMLElement) => element.getClientRects().length > 0;
const delay = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = document.createElement("iframe");
frame.style.width = "1430px";
frame.style.height = "900px";
let app: Document;
let win: Window & typeof globalThis;
let requests = 0;
let holdNext = false;
let release: (() => void) | undefined;
const operations = createStatusPlan();
const privateReasoning = "REASONING_FIXTURE_NOT_FOR_REVIEW";
const invalidJson = '{\r\n  "summary" : "原样文本",\r\n  "operations": [\r\n' +
  '    {"op":"create_book","name":"暂存资源"},\r\n' +
  '    {"type":"create_book", "name": "' + "诊断".repeat(1120) + '"}\r\n  ]\r\n}';
let reply = JSON.stringify(operations);
let clipboardText = "";

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function until<T>(read: () => T | false | null | undefined, message: string): Promise<T> {
  const started = performance.now();
  do {
    const value = read();
    if (value) return value;
    await delay();
  } while (performance.now() - started < 9000);
  throw new Error("Timed out: " + message + "\n" + (app?.body.textContent ?? "").slice(-1400));
}
async function openApp() {
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  frame.src = "/workbench-app";
  if (!frame.isConnected) document.body.append(frame);
  await loaded;
  app = frame.contentDocument!;
  win = frame.contentWindow as typeof win;
  win.confirm = () => true;
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: {
    writeText: async (content: string) => { clipboardText = content; },
  } });
  const native = win.fetch.bind(win);
  win.fetch = async (request, init) => {
    if (!String(request).includes("/mock/chat/completions")) return native(request, init);
    requests++;
    const body = String(init?.body);
    const system: string = JSON.parse(body).messages[0].content;
    check(system.includes('必须包含字符串字段 "op"') && system.includes('禁止使用 "type" 或 "action" 替代 "op"'),
      "The system prompt must require the op key.");
    if (system.includes("下面是完整的顶层 JSON 示例")) {
      const exampleStart = system.indexOf("\n{\n") + 1;
      const exampleEnd = system.indexOf("\n}\n", exampleStart) + 2;
      const example = JSON.parse(system.slice(exampleStart, exampleEnd));
      for (const name of ["create_book", "create_entry", "generate_regex", "create_group", "card_rp"]) {
        check(example.operations.some(({ op }) => op === name), "Missing prompt example: " + name);
      }
      const exampleCard = { ...fixtureCard, id: "示例角色卡稳定ID" };
      const result = planProtocolOperations(example, {
        protocols: [], books: [], cards: [exampleCard], library: { entries: [], folders: [], groups: [] }, links: [],
      }, new Set([resourceKey("card", exampleCard.id)]));
      check(!result.errors.length, "Prompt example failed validation: " + result.errors.join(" "));
    } else {
      check(system.includes("本会话已有创作内容") && system.includes("按实际 ID 作局部更新"), "Missing incremental guidance");
    }
    check(body.includes("Selected biography") && body.includes("保留开场"), "Selected cross-module content missing.");
    check(!body.includes("UNSELECTED_SECRET") && body.includes("fixture-entry"), "Unexpected context selection.");
    if (holdNext) {
      holdNext = false;
      await new Promise<void>((resolve) => { release = resolve; });
    }
    const response = { choices: [{ delta: { reasoning_content: privateReasoning, content: reply } }] };
    return new Response("data: " + JSON.stringify(response) + "\n\ndata: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  };
}
function button(label: string, root: ParentNode = app) {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find((element) =>
    visible(element) && !element.disabled && element.textContent?.trim() === label);
}
async function click(label: string, root?: ParentNode) {
  (await until(() => button(label, root), "button " + label)).click();
  await delay();
}
function field(label: string, tag: string, root: ParentNode = app) {
  return [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(tag)].find((element) =>
    visible(element) && (element.getAttribute("aria-label") === label || element.getAttribute("placeholder") === label ||
      [...element.labels ?? []].some((item) => item.textContent?.trim().startsWith(label))));
}
async function enter(label: string, value: string, tag: string, root?: ParentNode) {
  const element = await until(() => field(label, tag, root), "field " + label);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
  check(setter, "Missing native value setter.");
  setter.call(element, value);
  element.dispatchEvent(new win.Event(tag === "select" ? "change" : "input", { bubbles: true }));
  await delay();
}
async function checkLabel(label: string) {
  const element = await until(() => field(label, 'input[type="checkbox"]') as HTMLInputElement | undefined, label);
  if (!element.checked) element.click();
  await delay();
}
async function plan() {
  const draft = await until(() => [...app.querySelectorAll<HTMLTextAreaElement>("textarea")].find((element) =>
    visible(element) && element.placeholder.includes("描述要创建")), "collaboration chat");
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(draft), "value")?.set;
  check(setter, "Missing chat setter.");
  setter.call(draft, "协同创建档案状态系统并保留正文。");
  draft.dispatchEvent(new win.Event("input", { bubbles: true }));
  await delay();
  await click("生成协同计划");
}
async function approve() {
  const review = await until(() => app.querySelector<HTMLDialogElement>("dialog[open]"), "plan review");
  check(!review.querySelector('[aria-label="模型最终 JSON"]'), "Raw JSON diagnosis remains visible in a valid plan.");
  check(review.textContent?.includes("内容") || review.textContent?.includes("content"), "Worldbook text diff missing.");
  check(review.textContent?.includes("档案组") && review.textContent?.includes("档案员"), "Group or character missing from impact.");
  for (const label of ["已审核输出协议变更", "已审核世界书变更", "已审核正则及组变更", "已审核角色卡变更", "确认影响范围及删除项"]) {
    await checkLabel(label);
  }
  await click("预检协议正则及保留样本", review);
  await until(() => review.querySelector('[aria-label="计划预检"]')?.textContent?.includes("旧字段名 · 通过"), "plan alias preflight");
  await checkLabel("确认影响范围及删除项");
  await click("确认并应用整批", review);
  await until(() => !app.querySelector("dialog[open]") && workspace().outputProtocols?.some(({ name }) => name === "档案状态"), "batch saved");
}

async function run() {
  localStorage.setItem(storageKey, JSON.stringify({
    characters: [fixtureCard, hiddenCard], activeCharacterId: fixtureCard.id,
    links: [{ a: { kind: "character", id: hiddenCard.id }, b: { kind: "worldbook", id: fixtureBook.id } }],
    worldbooks: [fixtureBook], activeWorldBookId: fixtureBook.id,
    regexLibrary: { entries: [fixtureScript], folders: [], groups: [] },
    apiProfiles: [{ id: "mock", name: "Mock", type: "openai", baseUrl: location.origin + "/mock", apiKey: "",
      models: ["protocol-fixture"], temperature: null, maxTokens: 4096, contextTokens: 128000 }],
    activeProfileIds: { protocol: "mock::protocol-fixture" },
  }));
  await openApp();
  await click("输出协议");
  await click("协同参考与编辑范围");
  await click("全部展开");
  await checkLabel("参考 条目 · 档案世界 / 轮次规则");
  await checkLabel("参考 角色卡 · 档案员");
  await checkLabel("允许编辑 条目 · 档案世界 / 轮次规则");
  await checkLabel("允许编辑 角色卡 · 档案员");
  await click("完成选择");

  reply = "模型的结构化输出如下：\n```json\n" + invalidJson + "\n```";
  await plan();
  const failed = await until(() => app.querySelector<HTMLDialogElement>("dialog[open]"), "invalid plan review");
  const diagnosis = failed.querySelector('[role="alert"]')?.textContent;
  check(diagnosis?.includes("操作 2 缺少操作类型字段「op」") && diagnosis.includes("「type」"),
    "Invalid plan did not diagnose the wrong key at its index.");
  const confirm = [...failed.querySelectorAll("button")].find((item) => item.textContent?.trim() === "确认并应用整批");
  check(confirm?.disabled, "Invalid plan offered to apply.");
  const jsonDetails = [...failed.querySelectorAll("details")].find((item) => item.querySelector("summary")?.textContent === "查看模型最终 JSON");
  check(jsonDetails && !jsonDetails.open, "Raw JSON was not available collapsed.");
  jsonDetails.querySelector("summary")?.click();
  const raw = failed.querySelector<HTMLElement>('[aria-label="模型最终 JSON"]');
  check(raw && visible(raw) && raw.textContent === invalidJson, "Raw JSON was truncated, reserialized or mixed with other content.");
  await click("复制原始 JSON", failed);
  check(clipboardText === invalidJson, "Clipboard did not contain the exact final JSON.");
  await until(() => JSON.stringify(workspace().chatSessions?.protocol ?? {}).includes("协同计划校验失败"), "diagnosis saved to chat history");
  check(!app.body.textContent?.includes(privateReasoning) && !JSON.stringify(workspace()).includes(privateReasoning),
    "Model reasoning leaked into the interface or persisted workspace.");
  await click("拒绝计划");
  check(!workspace().outputProtocols?.length && workspace().worldbooks.length === 1 &&
    workspace().worldbooks[0].entries[0].content === fixtureEntry.content, "Invalid plan changed a resource.");
  reply = JSON.stringify(operations);

  await plan();
  await click("拒绝计划");
  check(!workspace().outputProtocols?.length && workspace().worldbooks[0].entries[0].content === fixtureEntry.content &&
    workspace().regexLibrary.groups.length === 0, "Rejected plan changed a resource.");

  await plan();
  await approve();
  check(workspace().characters[0].rpResources.regex[0].kind === "group" && !workspace().characters[0].regexAssociations,
    "Design association altered packaging.");
  const undo = await until(() => [...app.querySelectorAll<HTMLButtonElement>("button")].find((element) =>
    visible(element) && !element.disabled && (element.title.includes("撤销") || element.textContent?.includes("撤销"))), "undo action");
  undo.click();
  await until(() => workspace().outputProtocols?.length === 0 && workspace().worldbooks[0].entries[0].content === fixtureEntry.content &&
    workspace().regexLibrary.groups.length === 0 && !workspace().characters[0].rpResources, "atomic undo");

  holdNext = true;
  await plan();
  await until(() => release, "held mock response");
  await click("角色卡");
  await enter("角色名字", "档案员（手工修改）", "input");
  release?.();
  await click("输出协议");
  await until(() => app.body.textContent?.includes("请求期间工作区资源已变化"), "conflict error");
  check(!workspace().outputProtocols?.length && workspace().worldbooks[0].entries[0].content === fixtureEntry.content,
    "Stale AI response committed a partial result.");

  await click("角色卡");
  await enter("角色名字", fixtureCard.name, "input");
  await click("输出协议");
  await plan();
  await approve();
  const saved = workspace();
  const protocol = saved.outputProtocols[0];
  const originalRank = protocol.fields[2].id;
  check(saved.worldbooks[0].entries[0].content.endsWith("保留结尾。"), "Worldbook patch dropped neighboring text.");
  check(saved.regexLibrary.entries[1].protocolBindings[0].captures[2].fieldId === originalRank, "Stable capture binding missing.");

  await click("编辑协议");
  const editor = await until(() => app.querySelector<HTMLDialogElement>("dialog[open]"), "protocol edit");
  const rank = [...editor.querySelectorAll("fieldset")][2];
  await enter("玩家显示名称", "档案等级", "input", rank);
  await click("保存协议", editor);
  await until(() => workspace().outputProtocols[0].fields[2].displayName === "档案等级", "display edit");
  check(workspace().outputProtocols[0].fields[2].id === originalRank, "Display name replaced a stable field ID.");

  await enter("协议样本", "alias", "select");
  await click("去工作台验证");
  check((await until(() => button("输出协议验证"), "protocol purpose")).getAttribute("aria-pressed") === "true",
    "Protocol shortcut opened the wrong purpose.");
  check(app.querySelector('button[aria-label="要核对的输出协议"]')?.textContent?.includes(protocol.name), "Protocol shortcut did not select the current protocol.");
  await click("运行测试");
  await until(() => app.querySelector('[aria-label="输出协议验证结果"]')?.textContent?.includes("通过"), "alias verified");
  await click("玩家看到的效果");
  const player = await until(() => [...app.querySelectorAll<HTMLIFrameElement>('iframe[title="隔离的玩家视图"]')].find(visible),
    "player preview");
  check(player.srcdoc.includes("等级 7") && player.sandbox.length === 0, "Player output or isolation incorrect.");
  await click("发给模型的文字");
  await until(() => field("发给模型的文字", "textarea")?.value.includes("序列：7"), "AI view retains raw alias output");
  await enter("示例原文", "missing", "select");
  await click("填入示例原文");
  const old = () => app.querySelector('[aria-label="测试结果预览"] [role="status"]')?.textContent;
  await until(() => old() === "上次结果已过期", "new sample marks validation result stale");
  await click("运行测试");
  await until(() => app.querySelector('[aria-label="输出协议验证结果"]')?.textContent?.includes("缺少必需字段"), "negative diagnosed");

  await click("普通正则测试");
  check(!field("要核对的输出协议", "select"), "Ordinary testing shows protocol settings.");
  await click("运行测试");
  await until(() => old() === "当前配置的结果", "ordinary run with a protocol remembered");
  check(!app.querySelector('[aria-label="输出协议验证结果"]'), "Ordinary run still checks the saved protocol.");
  await click("输出协议验证");
  check(app.querySelector('button[aria-label="要核对的输出协议"]')?.textContent?.includes(protocol.name), "Switching purpose lost the protocol selection.");

  await openApp();
  await click("输出协议");
  await until(() => app.body.textContent?.includes("档案等级") && app.body.textContent.includes("档案组"), "protocol and relations restored");
  await click("角色卡");
  const relations = await until(() => {
    const section = app.querySelector('[aria-label="RP 设计关联"]');
    return section?.textContent?.includes("档案组") && section;
  }, "card design restored");
  for (const name of ["输出协议关联", "AI 创作参考", "RP 设计关联", "导出时打包进角色卡"]) {
    check(relations.textContent?.includes(name), "Relationship help missing: " + name);
  }
  return { modelRequests: requests, stableFields: protocol.fields.length };
}

try {
  const metrics = await run();
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics }) });
} catch (reason) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL",
    error: reason instanceof Error ? reason.stack : String(reason) }) });
}
