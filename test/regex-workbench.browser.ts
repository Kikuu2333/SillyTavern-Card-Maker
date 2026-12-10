import { newRegexScript } from "../src/sillytavern/regex";
import { emptyCharacterCard } from "../src/types/character";
import { fixtureProtocol } from "./protocol-fixtures";
import { newWorldBook, newEntry } from "../src/types/worldbook";

const MAX_WAIT = 8000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

async function until<T>(get: () => T | undefined | false | null, label: string): Promise<T> {
  const started = performance.now();
  do {
    const current = get();
    if (current) return current;
    await wait(30);
  } while (performance.now() - started < MAX_WAIT);
  throw new Error("Timed out: " + label);
}

const panel = document.createElement("iframe");
panel.style.width = "1350px";
panel.style.height = "900px";
let app: Document;
const metrics: Record<string, number> = {};
const key = "stcm.workspace";
const settings = () => JSON.parse(localStorage.getItem(key) ?? "{}");
const visible = (item: HTMLElement) => item.getClientRects().length > 0;
function button(label: string) {
  return [...app.querySelectorAll<HTMLButtonElement>("button")]
    .find((item) => visible(item) && item.textContent?.trim() === label && !item.disabled);
}
async function click(label: string) {
  (await until(() => button(label), "button " + label)).click();
  await wait(30);
}
function input(label: string, tag = "textarea") {
  return [...app.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(tag)].find((item) =>
    visible(item) && (item.getAttribute("aria-label") === label || [...item.labels ?? []].some((part) =>
      part.textContent?.trim().startsWith(label))));
}
async function value(label: string, value: string, tag = "textarea") {
  const element = await until(() => input(label, tag), "field " + label);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
  check(setter, "Input setter unavailable");
  setter.call(element, value);
  element.dispatchEvent(new Event(tag === "select" ? "change" : "input", { bubbles: true }));
  await wait(45);
}
const outcome = () => app.querySelector('[aria-label="测试结果预览"] [role="status"]')?.textContent;
const frames = () => [...app.querySelectorAll<HTMLIFrameElement>('iframe[title="隔离的玩家视图"]')].filter(visible);
async function loadApp() {
  const loaded = new Promise<void>((resolve) => panel.addEventListener("load", () => resolve(), { once: true }));
  panel.src = "/workbench-app";
  if (!panel.isConnected) document.body.append(panel);
  await loaded;
  app = panel.contentDocument!;
}

function script(id: string, name: string, replaceString: string, extras = {}) {
  return {
    id, folderId: null, samples: [],
    script: { ...newRegexScript(), id: id + "-format", scriptName: name, findRegex: "/(?:raw|changed)/", replaceString,
      placement: [2], markdownOnly: true, ...extras },
  };
}
const negative = { id: "neg-sample", name: "No match", input: "negative", expected: "negative", options: {
  stage: "direct" as const, placement: 2, depth: null, isEdit: false, macros: {},
} };
const a = { ...script("a", "First", "First card"), samples: [negative] };
const filler = "<span>generated performance sample</span>".repeat(10_500);
const huge = "<section><strong>Large card</strong>" + filler + "</section>";
const canary = location.origin + "/blocked-resource";
const markup = 'Narrative **bold**\n\n```html\n<style>.demo{color:rgb(20,70,90);background:url(' + canary + ')}</style>\n' +
  '<div class="demo">First block<img src="' + canary + '"><script>document.body.dataset.scriptRan="yes"</script></div>\n```\n\n' +
  '<div onclick="document.body.dataset.scriptRan=1">Second block</div>\n<a href="' + canary + '">Muted link</a>\n' +
  '<iframe src="' + canary + '"></iframe>';
const card = { ...emptyCharacterCard(), id: "char", name: "Fixture Card", description: "Card reference fixture",
  regexAssociations: [{ kind: "group", id: "group" }] };
const worldbook = newWorldBook();
worldbook.name = "Fixture World";
worldbook.entries.push({ ...newEntry(), name: "Read-only entry", content: "Fixture output rule" });

async function run() {
  const protocol = fixtureProtocol();
  localStorage.setItem(key, JSON.stringify({
    outputProtocols: [protocol],
    regexWorkbench: { purpose: "test", protocolId: protocol.id },
    characters: [card], activeCharacterId: card.id, worldbooks: [worldbook], activeWorldBookId: worldbook.id,
    regexLibrary: {
      entries: [a, script("html", "Second", markup), script("large", "Third", huge)],
      folders: [], groups: [{ id: "group", name: "First group", scriptIds: ["a"] }],
    },
    apiProfiles: [{
      id: "fake", name: "Mock", type: "openai", baseUrl: location.origin + "/mock", apiKey: "", models: ["fixture"],
      temperature: null, maxTokens: 4096, contextTokens: 128000,
    }],
    activeProfileIds: { regex: "fake::fixture" },
  }));
  await loadApp();
  await click("正则");
  await click("测试工作台");
  check((await until(() => button("普通正则测试"), "regular testing purpose")).getAttribute("aria-pressed") === "true",
    "Regular testing is not selected");
  check(!input("要核对的输出协议", "select"), "Ordinary testing demands a protocol");
  const advanced = await until(() => [...app.querySelectorAll<HTMLDetailsElement>("details")].find((item) =>
    visible(item) && item.querySelector("summary")?.textContent?.trim().startsWith("高级设置")), "advanced test settings");
  check(!advanced.open && advanced.textContent?.includes("每条正则的等待上限") && advanced.textContent.includes("测试用占位符值"),
    "Advanced controls must be grouped in a section that starts closed");
  panel.style.width = "1024px";
  await wait(50);
  const controls = app.querySelector('[aria-label="统一正则测试工作台"]')!;
  check(controls.scrollWidth <= controls.clientWidth, "Test controls overflow the minimum desktop width");
  panel.style.width = "1350px";
  await click("测试正则");
  const chooseScript = await until(() => [...app.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((item) =>
    visible(item) && item.closest("label")?.textContent?.includes(a.script.scriptName)), "test script radio");
  chooseScript.click();
  await value("测试原文", "raw");
  await click("运行测试");
  await until(() => input("替换后的文字")?.value === "First card" && outcome() === "当前配置的结果", "ordinary test result");
  advanced.querySelector("summary")?.click();
  await value("每条正则的等待上限", "1600", "input");
  await until(() => outcome() === "上次结果已过期", "timeout change marks previous result");
  await value("每条正则的等待上限", "1500", "input");
  advanced.querySelector("summary")?.click();
  await click("美化预览");
  check(!input("要核对的输出协议", "select"), "Player preview demands a protocol");
  check(button("玩家看到的效果")?.getAttribute("aria-pressed") === "true", "Preview did not select the player view");
  await click("替换后的文字");
  await click("另存为模板");
  await value("模板名称", "Reusable input", "input");
  await click("保存模板");
  await until(() => settings().regexTemplates?.[0]?.input === "raw", "template saved");
  await value("测试原文", "changed");
  check(settings().regexTemplates[0].input === "raw", "Temporary edits changed template");
  await click("恢复模板原文");
  check(input("测试原文")?.value === "raw", "Restore template original failed");
  await click("对比多个方案");
  for (const id of ["a", "html", "large"]) {
    await click("添加方案");
    const summaries = [...app.querySelectorAll<HTMLElement>("summary")].filter((item) =>
      visible(item) && item.textContent?.trim() === "添加正则、正则组、角色卡或预设");
    const summary = summaries[summaries.length - 1];
    summary.click();
    const name = ({ a: "First", html: "Second", large: "Third" } as Record<string, string>)[id];
    const choice = await until(() => [...summary.parentElement!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      .find((item) => item.getAttribute("aria-label") === "加入队列 " + name), "comparison choice " + id);
    choice.click();
  }
  await click("运行测试");
  let started = performance.now();
  await until(() => [...app.querySelectorAll<HTMLTextAreaElement>("textarea")].some((item) => item.value === huge), "complete large source");
  metrics.sourceMs = Math.round(performance.now() - started);
  await click("玩家看到的效果");
  started = performance.now();
  const loaded = await until(() => frames().length === 3 && frames(), "three HTML previews");
  const html = loaded[1].srcdoc;
  check(html.includes("<strong>bold</strong>") && html.includes("First block") && html.includes("Second block"), "HTML or Markdown blocks missing");
  check(html.includes("color:rgb(20,70,90)") && !html.includes("<script>") && !html.includes(" onclick=") &&
    !html.includes("<iframe") && !html.includes(" href="), "Sanitized HTML unexpected");
  check(loaded[2].srcdoc.includes(filler), "Large preview truncated");
  check(loaded.every((frame) => frame.hasAttribute("sandbox") && frame.sandbox.length === 0), "Sandbox flags relaxed");
  await wait(250);
  check(loaded.every((frame) => frame.contentDocument === null), "Preview shares app origin");
  metrics.previewMs = Math.round(performance.now() - started - 250);
  metrics.renderedChars = huge.length;
  await click("桌面宽度");
  check(frames()[2].style.width === "1040px", "Desktop width failed");
  await click("手机宽度");
  check(frames()[2].style.width === "390px", "Mobile width failed");
  for (let index = 0; index < 3; index++) {
    await click("发给模型的文字");
    check(frames().length === 0, "Player frames retained outside player view");
    await click("玩家看到的效果");
    await until(() => frames().length === 3, "previews after switching");
  }
  check(outcome() === "当前配置的结果", "Display-only controls expired the run");
  await value("测试原文", "changed");
  await until(() => outcome() === "上次结果已过期", "edited original marks previous result");
  await click("运行测试");
  await until(() => outcome() === "当前配置的结果", "second comparison run");
  await click("正则编辑");
  await value("替换内容", "First card edited");
  await click("测试工作台");
  await until(() => outcome() === "上次结果已过期", "edited script marks previous result");
  await click("正则编辑");
  await value("替换内容", a.script.replaceString);
  await click("测试工作台");
  await click("角色卡");
  check(frames().length === 0, "Hidden previews retained after page switch");
  await click("测试角色卡正则");
  await click("运行测试");
  await until(() => outcome() === "当前配置的结果" && frames().length === 1 && frames()[0].srcdoc.includes("First card"),
    "card group executed with the current configuration");
  await click("世界书");
  await click("正则");
  check(input("测试原文")?.value === "changed", "Input lost after switching page");

  let mockCount = 0;
  const outputs = [
    { summary: "新增一个完整的状态正则并保存样本", operations: [
      { op: "create_folder", tempId: "folder", name: "AI tree" },
      { op: "create_script", tempId: "new", folderId: { tempId: "folder" },
        fields: { scriptName: "AI generated", findRegex: "/hello/", replaceString: "WORLD", placement: [2],
          disabled: false, trimStrings: [], markdownOnly: false, promptOnly: false, runOnEdit: false,
          substituteRegex: 0, minDepth: null, maxDepth: null } },
      { op: "create_group", name: "AI group", scriptIds: [{ tempId: "new" }] },
    ], samples: [
      { scriptId: { tempId: "new" }, name: "Positive", input: "hello", expected: "WORLD", expectedMatches: 1 },
      { scriptId: { tempId: "new" }, name: "Negative", input: "bye", expected: "bye", expectedMatches: 0 },
    ] },
    { summary: "先尝试仅更新替换", operations: [
      { op: "update_script", id: "a", fields: { replaceString: "WRONG" } },
    ], samples: [{ scriptId: "a", name: "Original expectation", input: "raw", expected: "FIXED", expectedMatches: 1 }] },
    { summary: "保留原预期并修复替换", operations: [
      { op: "update_script", id: "a", fields: { replaceString: "FIXED" } },
    ] },
  ];
  const win = panel.contentWindow as Window & typeof globalThis;
  const realFetch = win.fetch.bind(win);
  win.fetch = async (request, init) => {
    if (!String(request).includes("/mock/chat/completions")) return realFetch(request, init);
    const body = String(init?.body);
    check(body.includes("正则"), "Missing policy context in model request");
    check(body.includes("Fixture output rule") && body.includes("Card reference fixture") &&
      body.includes("First card"), "Missing selected worldbook, character field, or dynamic group reference");
    if (mockCount === 2) check(body.includes("Original expectation") && body.includes("失败"), "Missing failure feedback");
    const output = outputs[mockCount++];
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(output) } }] }) +
      '\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  };
  await click("AI 创作");
  await click("世界书参考");
  await value("当前会话的参考范围", "full", "select");
  await click("关闭");
  await click("正则创作参考");
  await click("全部展开");
  for (const label of ["参考 description", "参考 First group", "可编辑 " + a.script.scriptName]) {
    const found = await until(() => [...app.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((item) =>
      visible(item) && item.getAttribute("aria-label") === label), "reference " + label);
    found.click();
    await wait(35);
  }
  const referencesDialog = [...app.querySelectorAll("dialog")].find((item) => item.open);
  referencesDialog?.querySelector<HTMLButtonElement>('[aria-label="关闭对话框"]')?.click();
  const chat = () => [...app.querySelectorAll("textarea")].find((item) => visible(item) && item.placeholder.includes("描述匹配"));
  const send = async (text: string) => {
    const entry = await until(chat, "AI prompt");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(entry), "value")?.set?.call(entry, text);
    entry.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(35);
    await click("生成正则计划");
  };
  await send("请生成完整正则，自动分类并测试正反案例。");
  await until(() => app.body.textContent?.includes("Positive · 通过") && app.body.textContent?.includes("Negative · 通过"), "actual AI sample results");
  check(!settings().regexLibrary.entries.some((entry: { script: { scriptName: string } }) => entry.script.scriptName === "AI generated"), "Applied before confirmation");
  await click("确认应用");
  await until(() => settings().regexLibrary.entries.some((entry: { script: { scriptName: string } }) => entry.script.scriptName === "AI generated"), "AI saved script");
  await click("撤销AI修改(1)");
  await until(() => settings().regexLibrary.entries.length === 3, "AI rollback");
  await send("将第一条的替换改成正确值，先验证样本。");
  await until(() => app.body.textContent?.includes("Original expectation · 失败") && app.body.textContent?.includes("影响角色卡 Fixture Card"), "failure and shared impact");
  const failed = [...app.querySelectorAll("details")].find((element) => element.textContent?.includes("Original expectation · 失败") &&
    element.querySelector("button")?.textContent === "带本次结果继续修改");
  check(failed, "Failed test details missing");
  failed.open = true;
  await wait(40);
  failed.querySelector("button")!.click();
  await send("根据失败原因修复，并重新执行同一个样本。");
  await until(() => app.body.textContent?.includes("Original expectation · 通过"), "repair retests original expectation");
  const confirm = [...app.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .find((item) => visible(item) && item.closest("label")?.textContent?.includes("我已核对"));
  check(confirm, "Shared confirmation missing");
  confirm.click();
  await click("确认应用");
  await until(() => settings().regexLibrary.entries[0].script.replaceString === "FIXED", "repair saved");
  check(settings().regexLibrary.entries[0].script.findRegex === a.script.findRegex, "Find expression changed");
  check(settings().regexLibrary.entries[0].samples[0].expected === "negative", "Existing expected value was replaced");
  check(settings().worldbooks[0].entries[0].content === worldbook.entries[0].content, "Read-only reference modified");
  await until(() => settings().chatSessions?.regex?.sessions[0]?.messages.length >= 6, "chat saved");
  await loadApp();
  await click("正则");
  await click("测试工作台");
  await until(() => input("测试原文")?.value === "changed", "Input restored on reload");
  check(settings().regexTemplates[0].input === "raw", "Template lost on reload");
  check(settings().regexWorkbench.width === 390, "Preview width lost on reload");
  check(button("美化预览")?.getAttribute("aria-pressed") === "true", "Preview purpose lost on reload");
  check(settings().regexWorkbench.protocolId === protocol.id, "Ordinary and preview modes erased the saved protocol");
  await click("AI 创作");
  await until(() => app.body.textContent?.includes("保留原预期并修复替换"), "chat restored");
}

try {
  await run();
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "PASS", metrics }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ status: "FAIL", error: String(error) + "\n" + (error as Error).stack +
    "\n" + app?.body.textContent?.replace(/\s+/g, " ").slice(0, 3800) }) });
}
