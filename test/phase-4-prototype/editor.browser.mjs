import createDOMPurify from "dompurify";

const asset = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40" width="80" height="40">
<defs>
  <path id="shape" d="M0 0H80V40H0Z"/>
  <linearGradient id="paint"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>
  <pattern id="grid" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0H2V2Z" fill="#fff"/></pattern>
  <mask id="mask"><rect width="80" height="40" fill="#fff"/></mask>
  <clipPath id="clip"><rect width="80" height="40"/></clipPath>
  <filter id="filter"><feOffset dx="0" dy="0"/></filter>
</defs>
<use href="#shape" fill="url(#paint)" mask="url(#mask)" clip-path="url(#clip)" filter="url(#filter)"/>
<rect width="4" height="4" fill="url(#grid)"/>
<use href="/canary"/>
<script>window.untrustedFixture = true</script>
<foreignObject width="40" height="40"><p>禁止的嵌套内容</p></foreignObject>
<g onclick="window.untrustedFixture = true"><animate attributeName="opacity" dur="1s"/></g>
</svg>`;

const moduleText = `<article class="card"><h2 data-edit-id="title">编辑测试</h2>
<div data-edit-id="crest">${asset}</div><div data-edit-id="copy">${asset}</div>
<img src="/canary" loading="eager" alt="图片占位测试">
<script>window.untrustedFixture = true</script></article>`;

const urlAttributes = new Set(["fill", "stroke", "filter", "mask", "clip-path", "marker-start", "marker-mid", "marker-end"]);
const safeId = /^[A-Za-z][\w-]{0,63}$/;
const localSource = /^#([A-Za-z][\w-]{0,63})$/;
const localPaint = /^url\(\s*#([A-Za-z][\w-]{0,63})\s*\)$/;
const purify = createDOMPurify(window);
purify.addHook("uponSanitizeAttribute", (_node, data) => {
  if (["href", "xlink:href"].includes(data.attrName)) data.keepAttr = localSource.test(data.attrValue);
  if (urlAttributes.has(data.attrName) && /url/i.test(data.attrValue)) data.keepAttr = localPaint.test(data.attrValue);
});

function sanitize(input) {
  const inert = document.createElement("template");
  inert.innerHTML = input;
  const result = purify.sanitize(inert.content, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_TAGS: ["use"],
    ADD_ATTR: ["data-edit-id"],
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["script", "style", "foreignObject", "animate", "animateMotion", "animateTransform", "set",
      "image", "feImage", "iframe", "object", "embed", "base", "meta", "link", "form", "a"],
    FORBID_ATTR: ["style", "src", "srcset", "ping", "action", "formaction"],
    RETURN_DOM_FRAGMENT: true,
  });
  const identifiers = new Set();
  for (const [index, svg] of [...result.querySelectorAll("svg")].entries()) {
    const ids = new Map();
    for (const node of svg.querySelectorAll("[id]")) {
      const id = node.id;
      check(safeId.test(id) && !ids.has(id), "SVG 标识重复或不合法");
      ids.set(id, "symbol" + index + "-" + id);
      identifiers.add(ids.get(id));
      node.id = ids.get(id);
    }
    for (const node of svg.querySelectorAll("*")) {
      const tag = node.localName;
      for (const attribute of [...node.attributes]) {
        const { name, value } = attribute;
        const href = ["href", "xlink:href"].includes(name) && ["use", "linearGradient", "radialGradient", "pattern"].includes(tag);
        const match = href ? localSource.exec(value) : urlAttributes.has(name) ? localPaint.exec(value) : null;
        if (match) {
          const mapped = ids.get(match[1]);
          if (!mapped) node.removeAttributeNode(attribute);
          else attribute.value = href ? "#" + mapped : "url(#" + mapped + ")";
        } else if (["href", "xlink:href"].includes(name)) {
          node.removeAttributeNode(attribute);
        }
      }
    }
    for (const use of svg.querySelectorAll("use")) if (!(use.hasAttribute("href") || use.hasAttribute("xlink:href"))) use.remove();
  }
  const container = document.createElement("template");
  container.content.append(result);
  return { markup: container.innerHTML, ids: identifiers.size };
}

// Fixed-shape fixture scanner. Production needs parser locations and meaningful diagnostics.
function fixtureLocations(source) {
  const map = new Map();
  for (const match of source.matchAll(/<(?:h2|div) data-edit-id="([a-z]+)">/g)) {
    check(!map.has(match[1]), "编辑 ID 重复");
    map.set(match[1], { moduleId: "sample-module", start: match.index, end: match.index + match[0].length });
  }
  return map;
}

function decorationCss(saved) {
  return `body{background-image:url('/canary')}
.card{position:relative;min-height:250px;container-type:inline-size}
[data-edit-id=crest]{position:absolute;top:55px;left:${saved.base.x}%;width:80px;touch-action:none}
@container (max-width:400px){[data-edit-id=crest]{left:${saved.phone.x}%}}`;
}

function check(pass, message) { if (!pass) throw new Error(message); }

// Included verbatim in the browser's hash policy. No author content is interpolated into it.
const bridge = `(() => {
  const session = document.documentElement.dataset.session;
  const expectedParent = document.documentElement.dataset.parent;
  const crest = document.querySelector('[data-edit-id=crest]');
  const initialElement = crest;
  const initialDocument = document;
  const initialCopy = document.querySelector('[data-edit-id=copy]');
  const reply = (kind, data) => parent.postMessage({ session, kind, ...data }, expectedParent);
  let active, frame = 0, delta = 0, updates = 0;
  crest.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    active = event.clientX;
    reply('selected', { id: 'crest', width: crest.getBoundingClientRect().width, x: crest.offsetLeft });
  });
  window.addEventListener('pointermove', (event) => {
    if (active === undefined) return;
    delta = event.clientX - active;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      updates++;
      crest.style.transform = 'translateX(' + delta + 'px)';
    });
  });
  window.addEventListener('pointerup', () => {
    if (active === undefined) return;
    active = undefined;
    reply('committed', { delta, updates, sameNodes: crest === initialElement && document === initialDocument &&
      document.querySelector('[data-edit-id=copy]') === initialCopy });
  });
  window.addEventListener('message', (event) => {
    if (event.source !== parent || event.origin !== expectedParent || event.data?.session !== session) return;
    if (event.data.kind === 'measure') {
      reply('measurement', { x: crest.offsetLeft, width: crest.closest('.card').clientWidth,
        refs: [...document.querySelectorAll('svg use')].map((use) => use.getAttribute('href')),
        fill: getComputedStyle(crest.querySelector('use')).fill,
        useWidth: crest.querySelector('use').getBBox().width,
        fixturesInert: window.untrustedFixture === undefined,
        features: ['path', 'defs', 'linearGradient', 'pattern', 'mask', 'clipPath', 'filter', 'use']
          .every((tag) => !!crest.querySelector(tag)) });
    } else if (event.data.kind === 'fixture-drag') {
      crest.dispatchEvent(new PointerEvent('pointerdown', { clientX: 25, button: 0, bubbles: true }));
      for (let x = 26; x <= 65; x++) window.dispatchEvent(new PointerEvent('pointermove', { clientX: x }));
      requestAnimationFrame(() => window.dispatchEvent(new PointerEvent('pointerup')));
    }
  });
  reply('ready', {});
})();`;

async function main() {
  const began = performance.now();
  const derived = sanitize(moduleText);
  check(derived.ids === 12, "共享 SVG 路径引用未独立编号");
  check(!/<(?:script|foreignObject|animate)|onclick|\/canary/i.test(derived.markup), "清洗结果包含禁用项");
  const template = document.createElement("template");
  template.innerHTML = derived.markup;
  const svg = template.content.querySelector("svg");
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
  const objectUrl = URL.createObjectURL(blob);
  let gradient;
  try {
    const previewImage = new Image();
    previewImage.src = objectUrl;
    await previewImage.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.drawImage(previewImage, 0, 0);
    gradient = [10, 70].map((x) => [...context.getImageData(x, 20, 1, 1).data]);
    check(gradient[0][0] > 200 && gradient[1][2] > 200 && gradient.every((pixel) => pixel[3] === 255),
      "清洗后的 SVG 渐变与 use 应实际绘制");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const positions = fixtureLocations(moduleText);
  check(moduleText.slice(positions.get("crest").start, positions.get("crest").end) === '<div data-edit-id="crest">', "源码映射");
  const serialized = JSON.stringify({ base: { x: 20 }, phone: { x: 45 } });
  const css = decorationCss(JSON.parse(serialized));
  const session = crypto.randomUUID();
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bridge));
  const digest = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  const policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + digest +
    "'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'";
  const frame = document.createElement("iframe");
  frame.width = "650";
  frame.height = "350";
  frame.setAttribute("sandbox", "allow-scripts");
  const pending = new Map();
  let accepted = 0;
  const until = (kind) => new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("等待 " + kind + " 超时")), 3000);
    pending.set(kind, (data) => { clearTimeout(deadline); resolve(data); });
  });
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.source !== frame.contentWindow || event.origin !== "null" || data?.session !== session) return;
    const callback = pending.get(data.kind);
    if (callback) { accepted++; pending.delete(data.kind); callback(data); }
  });
  const ready = until("ready");
  frame.srcdoc = `<!doctype html><html data-parent="${location.origin}" data-session="${session}"><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="${policy}"><style>${css}</style>${derived.markup}
<script>${bridge}</script><script>window.untrustedFixture = true;</script>`;
  document.body.append(frame);
  await ready;
  check(frame.contentDocument === null, "子页应为不透明来源");
  window.postMessage({ kind: "measurement", session }, location.origin);
  const measure = async () => {
    const response = until("measurement");
    frame.contentWindow.postMessage({ session, kind: "measure" }, "*");
    return response;
  };
  const wide = await measure();
  check(wide.fixturesInert && wide.features && wide.fill.includes("#symbol0-paint") && wide.useWidth === 80 &&
    JSON.stringify(wide.refs) === '["#symbol0-shape","#symbol1-shape"]', "SVG 特性或 CSP");
  check(Math.abs(wide.x / wide.width - 0.20) < 0.01, "桌面参数");
  frame.width = "350";
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const narrow = await measure();
  check(Math.abs(narrow.x / narrow.width - 0.45) < 0.01, "容器查询生效");
  frame.contentWindow.postMessage({ session: "expired", kind: "fixture-drag" }, "*");
  const selection = until("selected");
  const dragged = until("committed");
  frame.contentWindow.postMessage({ session, kind: "fixture-drag" }, "*");
  const selected = await selection;
  const commit = await dragged;
  check(positions.get(selected.id)?.moduleId === "sample-module" && selected.width === 80, "选中元素映射");
  check(commit.sameNodes && commit.delta === 40 && commit.updates === 1 && accepted === 5, "拖动合帧与原 DOM");
  return { svgIds: derived.ids, gradient, wide, narrow, commit, accepted, elapsedMs: Math.round(performance.now() - began) };
}

try {
  const metrics = await main();
  await fetch("/result", { method: "POST", body: JSON.stringify({ metrics }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: String(error) }) });
}
