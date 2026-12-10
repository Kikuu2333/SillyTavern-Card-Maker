import { resourceKey } from "../src/features/protocol/protocolPlan";
import { newRegexScript } from "../src/sillytavern/regex";
import { newWorldBook, newEntry } from "../src/types/worldbook";

const useReal = new URL(import.meta.url).searchParams.has("real");
const workspaceKey = "stcm.workspace";
const state = () => JSON.parse(localStorage.getItem(workspaceKey) ?? "{}");
const delay = (ms = 28) => new Promise((resolve) => setTimeout(resolve, ms));
const panel = document.createElement("iframe");
panel.style.cssText = "width:1400px;height:920px";
let app: Document;
let win: Window & typeof globalThis;
let modelCalls: { system: string; turns: { role: string; content: string }[] }[] = [];
let answers: string[] = [];
let createdTotal = 0;
const metrics: Record<string, unknown> = {};
const token = "UNSELECTED_TARGET_DO_NOT_DISCLOSE";
const beforeRegex = "/<status>([\\s\\S]*?)<\\/status>/g";
const alternateRegex = "/(?:<status>|^STATUS:)([\\s\\S]*?)(?:<\\/status>|$)/gm";
const fixtures = [
  "<status>Time: Dawn\nPlace: Lake\nRank: 2\nStatus: Alert</status>\nDM text Ash: Ready\nDM voice Bea: [audio]",
  "<status>Rank: 3\nCorruption: 15%\nStill alert</status>\nDM voice Bea: [audio]\nDM text Ash: Here\nDM text Bea: Wait",
  "STATUS: Place: Gate\nCondition unchanged",
  "<status>Place: Gate\nCondition unchanged</status>\nDM text Ash: Safe",
];

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function until<T>(read: () => T | false | null | undefined, action: string): Promise<T> {
  const started = performance.now();
  do {
    const value = read();
    if (value) return value;
    await delay();
  } while (performance.now() - started < (useReal ? 45_000 : 9_000));
  throw new Error("等待失败 " + action + "\n" + (app?.body.textContent ?? "").slice(-2400));
}
const visible = (item: HTMLElement) => item.getClientRects().length > 0;
const dialog = () => [...app.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1);
const button = (label: string, root: ParentNode = app) => [...root.querySelectorAll<HTMLButtonElement>("button")]
  .find((one) => visible(one) && !one.disabled && (one.textContent?.trim() === label || one.getAttribute("aria-label") === label || one.title === label));
async function click(label: string, root?: ParentNode) {
  (await until(() => button(label, root), label)).click();
  await delay();
}
const field = (name: string, selector: string, root: ParentNode = app) =>
  [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector)].find((item) =>
    visible(item) && (item.getAttribute("aria-label") === name || item.labels?.[0]?.textContent?.trim().startsWith(name)));
async function type(name: string, next: string, selector = "textarea") {
  const input = await until(() => field(name, selector), name);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, next);
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
  await delay(45);
}
async function toggle(name: string, checked = true) {
  const input = await until(() => field(name, 'input[type="checkbox"]') as HTMLInputElement | undefined, name);
  if (input.checked !== checked) input.click();
  await delay(45);
  return input;
}

function book(name: string, id: string) {
  const value = { ...newWorldBook(), id, name, folders: [
    { id: "root", name: "规则", parentId: null }, { id: "mid", name: "港口", parentId: "root" },
    { id: "deep", name: "当班记录", parentId: "mid" },
  ] };
  value.entries = Array.from({ length: 275 }, (_, index) => ({
    ...newEntry("entry-" + index), folderId: index < 70 ? "deep" : null,
    name: index === 1 ? "同名条目" : "合成条目 " + index,
    content: index === 1 ? token : "仅测试条目 " + index,
  }));
  return value;
}
const east = book("东港", "east");
const west = book("西港", "west");
const oldPreset = { id: "legacy-preset", name: "旧预设", prompts: [], extra: { extensions: { regex_scripts: [
  { ...newRegexScript(), id: "old-client-id", scriptName: "旧脚本", findRegex: "legacy", disabled: true, extension: { seed: 3 } },
] } } };

async function openApp() {
  const loaded = new Promise<void>((resolve) => panel.addEventListener("load", () => resolve(), { once: true }));
  panel.src = "/workbench-app";
  if (!panel.isConnected) document.body.append(panel);
  await loaded;
  app = panel.contentDocument!;
  win = panel.contentWindow as typeof win;
  win.confirm = () => true;
  const actualFetch = win.fetch.bind(win);
  win.fetch = async (request, init) => {
    const url = String(request);
    if (!url.includes("/authoring/chat/completions") && !url.includes("/simulated/chat/completions") && !url.includes("/real/chat/completions")) {
      return actualFetch(request, init);
    }
    const messages = JSON.parse(String(init?.body)).messages as { role: string; content: string }[];
    modelCalls.push({ system: messages[0].content, turns: messages.slice(1) });
    if (url.includes("/real/")) return actualFetch(request, init);
    const reply = answers.shift();
    assert(reply, "缺少合成模型回复");
    return new Response("data: " + JSON.stringify({ choices: [{ delta: { content: reply } }] }) + "\n\ndata: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  };
}

const fields = (name: string, findRegex: string, replaceString: string, prompt = false) => {
  const { id: _id, ...script } = newRegexScript();
  return { ...script, scriptName: name, placement: [2], findRegex, replaceString, markdownOnly: !prompt, promptOnly: prompt };
};
const initialPlan = { summary: "合成 RP 资源", operations: [
  { op: "create_book", name: "模拟规则书", tempId: "book" },
  { op: "create_entry", tempId: "rule", bookId: { tempId: "book" }, fields: { name: "状态和私信规则",
    content: "Keep replies short. When present, wrap the status in <status> and </status>. Put each private message on its own line as DM text Ash: words or DM voice Bea: [audio]." } },
  { op: "create_script", tempId: "status", fields: fields("状态显示", beforeRegex, "<section data-status='yes'>$1</section>") },
  { op: "create_script", tempId: "dm", fields: fields("私信显示", "/^DM (text|voice) (.+)$/gm", "<div data-dm='$1'>$2</div>") },
  { op: "create_script", tempId: "hide", fields: fields("提示词隐藏状态", beforeRegex, "", true) },
  { op: "create_group", name: "模拟显示组", scriptIds: [{ tempId: "status" }, { tempId: "dm" }, { tempId: "hide" }] },
] };

async function plan(text: string, operations: { summary?: string; operations: unknown[] }) {
  answers.push(JSON.stringify(operations));
  const draft = await until(() => [...app.querySelectorAll("textarea")].find((item) =>
    visible(item) && item.placeholder.includes("描述要创建")), "协同对话");
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(draft), "value")!.set!.call(draft, text);
  draft.dispatchEvent(new win.Event("input", { bubbles: true }));
  await delay();
  await click("生成协同计划");
  await until(dialog, "协同审核或授权");
}

async function apply(...categories: string[]) {
  for (const category of categories) await toggle("已审核" + category + "变更");
  if (field("确认影响范围及删除项", 'input[type="checkbox"]')) await toggle("确认影响范围及删除项");
  await click("确认并应用整批");
  await until(() => !dialog(), "确认后关闭");
}

async function presets() {
  await click("预设");
  await click("提取内嵌正则");
  await until(() => state().presets?.[0]?.embeddedRegexIds?.[0], "旧预设补提取");
  const data = JSON.stringify({ name: "合成预设", prompts: [{ identifier: "main", content: "SYNTHETIC_PRESET_PROMPT", name: "Main" }],
    extensions: { unknown_extension: { preserved: true }, regex_scripts: [
      { ...newRegexScript(), id: "client-id", scriptName: "预设脚本", findRegex: "example", replaceString: "latest before", custom: { keep: "yes" } },
    ] } });
  const native = win.HTMLInputElement.prototype.click;
  win.HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return native.call(this);
    const transfer = new win.DataTransfer();
    transfer.items.add(new win.File([data], "fixture.json", { type: "application/json" }));
    this.files = transfer.files;
    this.onchange?.(new win.Event("change"));
  };
  try { await click("导入JSON"); } finally { win.HTMLInputElement.prototype.click = native; }
  const imported = await until(dialog, "预设导入选项");
  assert(imported.textContent?.includes("识别到 1 条"), "预设未显示识别数量");
  assert((field("提取为可编辑正则", "input", imported) as HTMLInputElement)?.checked, "默认未提取");
  await click("确认导入", imported);
  const scriptId = await until(() => state().presets?.[0]?.name === "合成预设" && state().presets[0].embeddedRegexIds?.[0], "提取和关联保存");
  await click("编辑");
  await type("替换内容", "Edited replacement");
  await until(() => state().regexLibrary.entries.find(({ id }: { id: string }) => id === scriptId)?.script.replaceString === "Edited replacement", "编辑已保存");
  assert(app.body.textContent?.includes("预设 合成预设"), "正则编辑页未显示预设影响");
  await click("预设");
  let exported: Blob | undefined;
  const makeUrl = win.URL.createObjectURL.bind(win.URL);
  const clickAnchor = win.HTMLAnchorElement.prototype.click;
  win.HTMLAnchorElement.prototype.click = () => {};
  win.URL.createObjectURL = (blob) => { exported = blob as Blob; return makeUrl(blob); };
  try {
    await click("导出JSON");
    await click("导出预设 JSON");
  } finally {
    win.URL.createObjectURL = makeUrl;
    win.HTMLAnchorElement.prototype.click = clickAnchor;
  }
  assert(exported, "没有导出文件");
  const output = JSON.parse(await exported.text());
  assert(output.extensions.unknown_extension.preserved && output.prompts[0].content === "SYNTHETIC_PRESET_PROMPT", "预设丢失原始配置");
  assert(output.extensions.regex_scripts.length === 1 && output.extensions.regex_scripts[0].replaceString === "Edited replacement" &&
    output.extensions.regex_scripts[0].custom.keep === "yes", "导出未使用最新脚本或产生重复");
  await click("测试预设正则");
  await until(() => state().regexWorkbench?.sequence?.[0]?.kind === "preset", "测试预设实际正则队列");
}

async function tree() {
  await click("输出协议");
  await click("协同参考与编辑范围");
  const picker = await until(dialog, "资源树");
  await click("全部展开", picker);
  await type("搜索协同资源", "东港 / 规则 / 港口 / 当班记录", "input");
  const batch = await toggle("参考目录 世界书 / 东港 / 规则 / 港口 / 当班记录（70 项）");
  assert(batch.checked, "批量勾选没有生效");
  await type("搜索协同资源", "", "input");
  await toggle("仅显示已选");
  assert(picker.textContent?.includes("已选 70 项"), "搜索或仅显示已选丢失选择");
  await toggle("仅显示已选", false);
  await type("搜索协同资源", "世界书 / 东港 / 规则 / 港口 / 当班记录", "input");
  await toggle("参考目录 世界书 / 东港 / 规则 / 港口 / 当班记录（70 项）", false);
  await type("搜索协同资源", "同名条目", "input");
  assert(picker.textContent?.includes("东港 / 规则 / 港口 / 当班记录 / 同名条目") &&
    picker.textContent.includes("西港 / 规则 / 港口 / 当班记录 / 同名条目"), "同名条目未显示真实路径");
  await toggle("参考 条目 · 西港 / 同名条目");
  await click("完成选择", picker);
  assert(JSON.parse(localStorage.getItem("stcm.tree.protocol-scope") ?? "{}")['["type","世界书"]'] === true, "展开状态未保存");
  await until(() => state().chatSessions?.protocol?.sessions[0]?.resourceScope?.references?.length === 1, "选择记录保存");
  await openApp();
  await click("输出协议");
  await click("协同参考与编辑范围");
  assert((await until(dialog, "恢复选择窗口")).textContent?.includes("已选 1 项"), "重启后会话选择未恢复");
  await type("搜索协同资源", "西港 / 规则 / 港口 / 当班记录 / 同名条目", "input");
  await toggle("参考 条目 · 西港 / 同名条目", false);
  await click("完成选择");
}

async function continuation() {
  await plan("创建用于模拟的状态规则和私信正则", initialPlan);
  const current = await until(dialog, "首次审核");
  assert(!current.textContent?.includes("额外授权"), "新建计划要求授权");
  await apply("世界书", "正则及组");
  const setup = await until(() => {
    const persisted = state();
    const scope = persisted.chatSessions?.protocol?.sessions[0]?.resourceScope;
    const status = persisted.regexLibrary?.entries?.find(({ script }: { script: { scriptName: string } }) => script.scriptName === "状态显示");
    return scope?.editable?.length === 6 && status && { scope, status };
  }, "实际创建 ID 自动加入本会话");
  createdTotal = setup.scope.editable.length;
  const { id } = setup.status;
  assert(setup.scope.editable.includes(resourceKey("script", id)) && !setup.scope.editable.includes(resourceKey("script", "status")), "自动纳入错误 ID");
  await plan("改刚刚创建的状态层标签", { operations: [
    { op: "patch_text", id, field: "replaceString", before: "data-status", after: "data-panel" },
  ] });
  assert(modelCalls.at(-1)?.system.includes(id) && modelCalls.at(-1)?.system.includes("data-status"), "下一轮缺少最新正文");
  assert(!modelCalls.at(-1)?.system.includes("下面是完整的顶层 JSON 示例"), "连续修改仍展示新建示例");
  await apply("正则及组");
  await until(() => state().regexLibrary.entries.find((item: { id: string }) => item.id === id)?.script.replaceString.includes("data-panel"), "稳定 ID 增量修改");
  assert(state().regexLibrary.entries.filter(({ script }: { script: { scriptName: string } }) => script.scriptName === "状态显示").length === 1,
    "后续修改创建了重复正则");
  await click("撤销AI修改(2)");
  await until(() => state().regexLibrary.entries.find((item: { id: string }) => item.id === id)?.script.replaceString.includes("data-status"), "撤销局部修改");

  const append = { operations: [{ op: "append_entry", bookId: east.id, id: "entry-1", text: "EXPLICIT_EDIT" }] };
  await plan("给尚未授权的东港条目追加规则", append);
  const permission = await until(dialog, "额外授权");
  assert(permission.textContent?.includes("追加正文") && !modelCalls.at(-1)?.system.includes(token), "未申请权限或正文泄露");
  await click("拒绝授权", permission);
  assert(state().worldbooks.find(({ id }: { id: string }) => id === east.id).entries[1].content === token, "拒绝授权仍写入");

  await plan("仅本次给东港条目追加", append);
  await toggle("允许向当前模型发送");
  answers.push(JSON.stringify(append));
  await click("仅本次授权");
  await until(() => dialog()?.textContent?.includes("已审核世界书变更"), "授权读取后重生成");
  assert(modelCalls.at(-1)?.system.includes(token), "重新生成未读已授权正文");
  await apply("世界书");
  await until(() => state().worldbooks.find(({ id }: { id: string }) => id === east.id).entries[1].content.includes("EXPLICIT_EDIT"), "仅本次提交");
  assert(!state().chatSessions.protocol.sessions[0].resourceScope.editable.includes(resourceKey("entry", east.id, "entry-1")), "仅本次授权被持久化");
  await click("撤销AI修改(2)");

  await plan("本会话继续修改东港条目", append);
  await toggle("允许向当前模型发送");
  answers.push(JSON.stringify(append));
  await click("当前会话持续授权");
  await until(() => dialog()?.textContent?.includes("已审核世界书变更"), "会话授权后重生成");
  await apply("世界书");
  await until(() => state().chatSessions.protocol.sessions[0].resourceScope.editable.includes(resourceKey("entry", east.id, "entry-1")), "持续授权会话记录");
  await plan("非法 ID 必须拒绝", { operations: [{ op: "delete_script", id: "made-up" }] });
  assert(dialog()?.querySelector('[role="alert"]')?.textContent?.includes("失效"), "非法 ID 被当作授权");
  await click("拒绝计划");
  await plan("非法操作必须拒绝", { operations: [{ op: "run_unknown", id }] });
  assert(dialog()?.querySelector('[role="alert"]')?.textContent?.includes("不支持"), "非法操作被当作授权");
  await click("拒绝计划");
  return id as string;
}

async function sessionIsolation() {
  const previous = state().chatSessions.protocol.sessions[0];
  await click("新对话");
  await until(() => state().chatSessions.protocol.activeId !== previous.id, "新会话启用");
  assert(!state().chatSessions.protocol.sessions[0].resourceScope, "新会话继承了其他会话权限");
  await toggle("应用后将新建资源加入本会话", false);
  await plan("不开启自动授权也允许新建", { operations: [{ op: "create_book", name: "自动纳入关闭合成书" }] });
  await apply("世界书");
  await until(() => state().worldbooks.some(({ name }: { name: string }) => name === "自动纳入关闭合成书"), "关闭自动纳入后的新建");
  assert(state().chatSessions.protocol.sessions[0].resourceScope.autoInclude === false &&
    state().chatSessions.protocol.sessions[0].resourceScope.editable.length === 0, "自动纳入关闭后仍新增权限");
  await click("☰");
  const previousNode = await until(() => [...app.querySelectorAll<HTMLDivElement>("div[title]")].filter((item) => visible(item) && item.title === previous.title).at(-1), "原会话");
  previousNode.click();
  await until(() => state().chatSessions.protocol.activeId === previous.id, "恢复原会话");
  assert(state().chatSessions.protocol.sessions.find(({ id }: { id: string }) => id === previous.id).resourceScope.editable.length > 0, "原会话范围丢失");
}

async function simulate(statusId: string) {
  await click("正则");
  await click("模拟 RP");
  await click("选择模拟资源（0）");
  await type("搜索模拟资源", "状态和私信规则", "input");
  await toggle("注入或选用 状态和私信规则");
  await type("搜索模拟资源", "模拟显示组", "input");
  await toggle("加入队列 模拟显示组");
  await click("完成选择");
  const run = async (index: number) => {
    if (!useReal) answers.push(fixtures[index]);
    const prompt = useReal ? "Act as a formatting test. Copy only the lines between BEGIN and END, including all tags literally.\nBEGIN\n" +
      fixtures[index] + "\nEND" : "模拟剧情第 " + (index + 1) + " 轮";
    await type("模拟剧情消息", prompt);
    await click("发送给模型");
    await until(() => state().simulation?.threads?.[0]?.turns?.length === index + 1, "模拟轮次 " + (index + 1));
    return state().simulation.threads[0].turns[index];
  };
  const first = await run(0);
  const second = await run(1);
  assert(modelCalls.at(-1)?.turns.at(-2)?.content === first.evaluation.run.ai &&
    !modelCalls.at(-1)?.turns.at(-2)?.content.includes("data-status"), "多轮上下文使用了玩家 HTML");
  if (!useReal) {
    assert(first.evaluation.run.player.includes("data-status") && first.evaluation.run.player.includes("data-dm='voice'"), "状态或语音私信未渲染");
    assert(second.evaluation.run.player.includes("Corruption: 15%") && second.evaluation.run.player.includes("Still alert"), "自由字段或描述丢失");
    assert(second.evaluation.run.steps.filter(({ stage, name }: { stage: string; name: string }) => stage === "display" && name === "私信显示")[0].result.matches.length === 3,
      "多条私信匹配数量错误");
  }
  const third = await run(2);
  assert(third.raw && third.request.system.some(({ text }: { text: string }) => text.includes("状态和私信规则")), "请求未保存原文或未实际注入规则");
  const send = [...app.querySelectorAll<HTMLButtonElement>("button")].filter((one) => visible(one) && one.textContent === "发送此轮到协同创作").at(-1)!;
  send.click();
  await until(() => app.body.textContent?.includes("已加入一轮模拟 RP 诊断"), "修复桥接");
  await plan("修复没有标签的状态段，保留原测试预期", { operations: [
    { op: "patch_text", id: statusId, field: "findRegex", before: beforeRegex, after: alternateRegex },
  ] });
  assert(!modelCalls.at(-1)?.system.includes("下面是完整的顶层 JSON 示例"), "模拟修复仍展示新建示例");
  assert(modelCalls.at(-1)?.system.includes("模拟 RP 诊断") && modelCalls.at(-1)?.system.includes(third.raw), "协同 AI 未收到该轮诊断");
  await apply("正则及组");
  await click("返回模拟 RP 复测");
  const retest = [...app.querySelectorAll<HTMLButtonElement>("button")]
    .filter((one) => visible(one) && one.textContent === "用原始回复重测").at(-1)!;
  retest.click();
  await until(() => state().simulation.threads[0].turns[2].evaluation.run.steps.length > 0 &&
    state().regexLibrary.entries.find((entry: { id: string }) => entry.id === statusId)?.script.findRegex === alternateRegex, "修复后用原文复测");
  assert(state().simulation.threads[0].turns[2].raw === third.raw, "复测覆盖了原始回复");
  if (!useReal) await until(() => state().simulation.threads[0].turns[2].evaluation.run.player.includes("data-status"), "原始失败样本修复");
  const newReply = await run(3);
  assert(newReply.raw && newReply.evaluation.run.steps.length > 0, "修复后新模型回复未测试");
  const sampleButton = [...app.querySelectorAll<HTMLButtonElement>("button")].filter((one) => visible(one) && one.textContent === "保存原始回复为样本").at(-1)!;
  sampleButton.click();
  await click("保存样本");
  await until(() => state().regexTemplates?.some(({ input }: { input: string }) => input === newReply.raw), "原文模板保存");
  if (useReal) metrics.realReplies = [first, second, third, newReply].map((turn) => ({
    raw: turn.raw, statusRendered: turn.evaluation.run.player.includes("data-status"),
    messagesRendered: turn.evaluation.run.player.includes("data-dm"),
  }));
  await openApp();
  await click("正则");
  await click("模拟 RP");
  await until(() => [...app.querySelectorAll("h3")].some((title) => visible(title) && title.textContent === "第 4 轮"), "模拟记录重启恢复");
  assert(!state().chatSessions.regex?.sessions?.length, "模拟记录混入正式正则创作");
}

async function run() {
  const profiles = [
    { id: "author", name: "Fixture author", type: "openai", baseUrl: location.origin + "/authoring", apiKey: "",
      models: ["author-fixture"], temperature: null, maxTokens: 4096, contextTokens: 128000 },
    { id: "sim", name: "Simulation", type: "openai", baseUrl: location.origin + (useReal ? "/real" : "/simulated"), apiKey: "",
      models: [useReal ? "phase-24-local" : "rp-fixture"], temperature: 0, maxTokens: 220, contextTokens: 8192 },
  ];
  const scripts = Array.from({ length: 100 }, (_, index) => ({
    id: "script-" + index, script: { ...newRegexScript(), scriptName: "合成正则 " + index }, folderId: null, samples: [],
  }));
  localStorage.setItem(workspaceKey, JSON.stringify({ worldbooks: [east, west], activeWorldBookId: east.id,
    presets: [oldPreset], activePresetId: oldPreset.id, apiProfiles: profiles, activeProfileIds: { protocol: "author::author-fixture" },
    regexLibrary: { entries: scripts, folders: [], groups: [] }, simulation: { activeId: "sim-thread", threads: [{
      id: "sim-thread", name: "合成模拟", selection: { profileId: "sim", model: profiles[1].models[0], resources: [], queue: [] }, turns: [],
    }] } }));
  await openApp();
  await presets();
  await tree();
  const statusId = await continuation();
  await sessionIsolation();
  await simulate(statusId);
  return { ...metrics, worldEntries: east.entries.length + west.entries.length, modelCalls: modelCalls.length, createdTotal, simulationRounds: 4 };
}
try {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics: await run() }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL", error: (error as Error).stack +
    "\n" + app?.body.textContent?.replace(/\s+/g, " ").slice(0, 3500) }) });
}
