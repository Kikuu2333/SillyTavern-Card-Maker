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
  const native = win.fetch.bind(win);
  win.fetch = async (request, init) => {
    if (!String(request).includes("/mock/chat/completions")) return native(request, init);
    requests++;
    const body = String(init?.body);
    check(body.includes("Selected biography") && body.includes("保留开场"), "Selected cross-module content missing.");
    check(!body.includes("UNSELECTED_SECRET") && body.includes("fixture-entry"), "Unexpected context selection.");
    if (holdNext) {
      holdNext = false;
      await new Promise<void>((resolve) => { release = resolve; });
    }
    return new Response("data: " + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(operations) } }] }) +
      "\n\ndata: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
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
  check(review.textContent?.includes("内容") || review.textContent?.includes("content"), "Worldbook text diff missing.");
  check(review.textContent?.includes("档案组") && review.textContent?.includes("档案员"), "Group or character missing from impact.");
  for (const label of ["已审核输出协议变更", "已审核世界书变更", "已审核正则及组变更", "已审核角色卡变更", "确认影响范围及删除项"]) {
    await checkLabel(label);
  }
  await click("预检协议正则及保留样本", review);
  await until(() => review.querySelector('[aria-label="计划预检"]')?.textContent?.includes("旧字段别名 · 通过"), "plan alias preflight");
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
  await checkLabel("允许编辑 条目 · 档案世界 / 轮次规则");
  await checkLabel("允许编辑 角色卡 · 档案员");
  await click("完成选择");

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
  await click("载入正则工作台");
  await click("运行工作台测试");
  await until(() => app.querySelector('[aria-label="输出协议验证结果"]')?.textContent?.includes("通过"), "alias verified");
  await click("玩家视图");
  const player = await until(() => [...app.querySelectorAll<HTMLIFrameElement>('iframe[title="隔离的玩家视图"]')].find(visible),
    "player preview");
  check(player.srcdoc.includes("等级 7") && player.sandbox.length === 0, "Player output or isolation incorrect.");
  await click("AI 视图");
  await until(() => field("AI 视图", "textarea")?.value.includes("序列：7"), "AI view retains raw alias output");
  await enter("样本类型", "missing", "select");
  await click("生成协议测试原文");
  await click("运行工作台测试");
  await until(() => app.querySelector('[aria-label="输出协议验证结果"]')?.textContent?.includes("缺少必需字段"), "negative diagnosed");

  await openApp();
  await click("输出协议");
  await until(() => app.body.textContent?.includes("档案等级") && app.body.textContent.includes("档案组"), "protocol and relations restored");
  await click("角色卡");
  await until(() => app.querySelector('[aria-label="RP 设计关联"]')?.textContent?.includes("档案组"), "card design restored");
  return { modelRequests: requests, stableFields: protocol.fields.length };
}

try {
  const metrics = await run();
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics }) });
} catch (reason) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL",
    error: reason instanceof Error ? reason.stack : String(reason) }) });
}
