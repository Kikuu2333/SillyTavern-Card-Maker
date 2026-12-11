import { hashArtBytes, MAX_SVG_BYTES, type ArtSource, type SvgInfo } from "./model";

export const SVG_POLICY = 1;
const NS = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";
const wordSet = (words: string) => new Set(words.split(/\s+/));
const elements = wordSet("svg g defs symbol use path rect circle ellipse line polyline polygon title desc text tspan linearGradient radialGradient stop pattern mask clipPath filter feGaussianBlur feOffset feFlood feBlend feComposite feMerge feMergeNode feColorMatrix");
const paint = wordSet("fill stroke color stop-color flood-color");
const references = wordSet("clip-path mask filter");
const lengths = wordSet("x y x1 x2 y1 y2 cx cy r rx ry fx fy fr dx dy width height stroke-width stroke-dashoffset font-size offset");
const numbers = wordSet("opacity fill-opacity stroke-opacity stop-opacity flood-opacity stroke-miterlimit");
const cssProps = wordSet("fill stroke color stop-color flood-color clip-path mask filter stroke-width fill-rule clip-rule opacity fill-opacity stroke-opacity stop-opacity flood-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit font-size font-family font-weight text-anchor dominant-baseline visibility display vector-effect");
const tokens = wordSet("viewBox preserveAspectRatio d points transform gradientTransform patternTransform stroke-dasharray stroke-linecap stroke-linejoin fill-rule clip-rule gradientUnits spreadMethod patternUnits patternContentUnits maskUnits maskContentUnits clipPathUnits filterUnits primitiveUnits vector-effect font-family font-weight text-anchor dominant-baseline visibility display result in in2 mode operator type values stdDeviation");
const features = wordSet("linearGradient radialGradient pattern mask clipPath filter use text");
const idPattern = /^[A-Za-z_][\w.-]{0,127}$/;
const lengthPattern = /^[+-]?(?:\d*\.?\d+)(?:e[+-]?\d+)?(?:%|px|em|ex|pt|pc|cm|mm|in)?$/i;
const numericList = /^[0-9.eE, +\t\r\n-]+$/;
const numberTokens = /[+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?/gi;
const maxValue = 1_000_000;
const refPattern = /^url\(\s*(['"]?)#([A-Za-z_][\w.-]{0,127})\1\s*\)$/;
const variablePattern = /^var\(\s*(--[a-zA-Z][\w-]{0,47})\s*\)$/;
const customName = /^--[a-zA-Z][\w-]{0,47}$/;

function finiteNumbers(value: string, limit = maxValue): boolean {
  return (value.match(numberTokens) ?? []).every((number) => Math.abs(Number(number)) <= limit);
}
function fixedColor(value: string): boolean {
  return /^(?:#[0-9a-f]{3,8}|[a-z]{1,24}|(?:rgba?|hsla?)\([0-9.,% /+-]{1,80}\))$/i.test(value) &&
    CSS.supports("color", value) && !/^(?:inherit|initial|unset|revert|currentcolor)$/i.test(value);
}
function numericValues(value: string, limit = maxValue) {
  return numericList.test(value) && finiteNumbers(value, limit);
}
function xml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
}

export function readSvgText(bytes: Uint8Array<ArrayBuffer>): string {
  if (!bytes.byteLength || bytes.byteLength > MAX_SVG_BYTES) throw new Error("SVG 原件须介于 1 字节和 2 MiB 之间。");
  const little = bytes[0] === 0xff && bytes[1] === 0xfe || Boolean(bytes[0] && bytes[1] === 0);
  const big = bytes[0] === 0xfe && bytes[1] === 0xff || Boolean(bytes[0] === 0 && bytes[1]);
  const head = new TextDecoder("ascii").decode(bytes.subarray(0, 512));
  const declared = /^<\?xml[^?]*encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1]?.toLowerCase();
  if (!little && !big && declared && !["utf-8", "utf8", "us-ascii", "iso-8859-1", "windows-1252"].includes(declared)) {
    throw new Error("暂不支持 SVG 声明的编码：" + declared);
  }
  try {
    return new TextDecoder(little ? "utf-16le" : big ? "utf-16be" : declared ?? "utf-8", { fatal: true }).decode(bytes);
  } catch { throw new Error("SVG 编码损坏或暂不受支持。"); }
}

export function svgTextBytes(source: string): Uint8Array<ArrayBuffer> {
  if (source.length > MAX_SVG_BYTES) throw new Error("SVG 源码超过 2 MiB。");
  // Pasted/edited text becomes UTF-8; replace any encoding left over from the original file.
  return new TextEncoder().encode(source.replace(/^(\uFEFF?<\?xml\b[^?]*?\bencoding\s*=\s*)(["'])[\w.-]+\2/i, '$1"UTF-8"'));
}

type RenderNode = { tag: string; children: Array<RenderNode | string>; attrs: Map<string, string>; links: Set<string> };
type SvgResult = { info: SvgInfo; preview: string | null };

export function deriveSvg(bytes: Uint8Array<ArrayBuffer>, namespace = "art"): SvgResult {
  if (!idPattern.test(namespace)) throw new Error("SVG 实例命名空间无效。");
  const source = readSvgText(bytes);
  const info: SvgInfo = { features: [], colors: [], palette: [], variables: [], diagnostics: [] };
  const issues = new Map<string, number>();
  const report = (message: string) => {
    if (issues.has(message) || issues.size < 45) issues.set(message, (issues.get(message) ?? 0) + 1);
    else issues.set("还有其他被限制的内容。", (issues.get("还有其他被限制的内容。") ?? 0) + 1);
  };
  const done = (preview: string | null): SvgResult => {
    info.diagnostics = [...issues].map(([message, count]) => count === 1 ? message : message + "（" + count + " 处）");
    return { info, preview };
  };

  // Strip comments and CDATA for the preflight only. No author DTD reaches the XML parser.
  const preflight = source.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) {
    const root = /^\s*(?:<\?[\s\S]*?\?>\s*)*<!DOCTYPE\s+(?:[\w.-]+:)?svg[\s>[\]]/i;
    const immediate = /^\s*(?:<\?[\s\S]*?\?>\s*)*<(?:[\w.-]+:)?svg(?:[\s/>])/;
    if ((!root.test(preflight) && !immediate.test(preflight)) ||
        !/<(?:[\w.-]+:)?svg(?:[\s/>])/i.test(preflight.replace(root, ""))) {
      throw new Error("发现 DTD，且无法确认 SVG 根元素。");
    }
    report("检测到 DTD 或实体声明。保留原件，停用预览。");
    return done(null);
  }
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || (root.namespaceURI && root.namespaceURI !== NS) ||
    doc.getElementsByTagNameNS("http://www.mozilla.org/newlayout/xml/parsererror.xml", "parsererror").length) {
    throw new Error("文件需要合法 XML 语法及 SVG 根元素。");
  }
  if ([...doc.childNodes].some((node) => node.nodeType === Node.PROCESSING_INSTRUCTION_NODE)) {
    report("已移除 XML 处理指令。");
  }

  const ids = new Map<string, RenderNode>();
  const colors = new Set<string>();
  const declared = new Set<string>();
  const requested = new Set<string>();
  const palette = new Set<SvgInfo["palette"][number]>();
  const used = new Set<string>();
  let count = 0;
  let paths = 0;
  let filters = 0;
  let uses = 0;
  let text = 0;
  const queue: Array<[Element, number]> = [[root, 1]];
  for (const [node, depth] of queue) {
    if (++count > 7000 || depth > 48 || node.attributes.length > 100) {
      report("SVG 的深度、节点数或属性数超出静态预览限制。");
      return done(null);
    }
    for (const child of node.children) queue.push([child, depth + 1]);
  }

  function safeValue(key: string, value: string): string | undefined {
    const ref = refPattern.exec(value);
    if (paint.has(key) || references.has(key)) {
      if (ref && key !== "color" && key !== "stop-color" && key !== "flood-color") return value;
      if (/^(?:none|inherit)$/i.test(value)) return value;
      if (references.has(key)) return undefined;
      if (/^currentcolor$/i.test(value)) { palette.add("currentColor"); return "currentColor"; }
      const variable = variablePattern.exec(value)?.[1];
      if (variable) { requested.add(variable); return value; }
      if (fixedColor(value)) { palette.add("fixed"); if (colors.size < 30) colors.add(value); return value; }
      return undefined;
    }
    if (lengths.has(key)) return lengthPattern.test(value) && finiteNumbers(value) ? value : undefined;
    if (numbers.has(key)) return lengthPattern.test(value) && !/[a-df-z]/i.test(value) && finiteNumbers(value, 16) ? value : undefined;
    if (!tokens.has(key)) return undefined;
    switch (key) {
      case "d":
        return /^[MZLHVCSQTA0-9.e,\s+-]+$/i.test(value) && finiteNumbers(value) ? value : undefined;
      case "points": case "viewBox": case "stroke-dasharray":
        return (key === "stroke-dasharray" && value === "none") || numericValues(value) ? value : undefined;
      case "stdDeviation":
        return numericValues(value, 12) && value.trim().split(/[\s,]+/).length <= 2 ? value : undefined;
      case "values": return value.length <= 400 && numericValues(value, 16) ? value : undefined;
      case "transform": case "gradientTransform": case "patternTransform":
        return value.length <= 500 && /^(?:(?:matrix|translate|scale|rotate|skew[XY])\(\s*[-+eE0-9.,\s]+\)\s*,?\s*)+$/.test(value) &&
          finiteNumbers(value, 10_000) ? value : undefined;
      case "font-family": return /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(value) ? value : undefined;
      case "preserveAspectRatio": return /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(value) ? value : undefined;
      default: return /^[a-z0-9_-]{1,48}$/i.test(value) ? value : undefined;
    }
  }

  let overLimit = false;
  function visit(element: Element): RenderNode | undefined {
    const tag = element.localName;
    if ((element.namespaceURI !== NS && (element.namespaceURI || root.namespaceURI)) || !elements.has(tag) ||
        (tag.startsWith("fe") && !element.closest("filter"))) {
      report("静态预览移除了元素 " + tag.slice(0, 40) + "。");
      return undefined;
    }
    if (features.has(tag)) used.add(tag);
    if (tag === "filter" && (++filters > 8 || element.children.length > 8 ||
      element.getAttribute("filterUnits") === "userSpaceOnUse" ||
      ["x", "y", "width", "height"].some((key) => {
        const value = element.getAttribute(key);
        if (!value) return false;
        const percent = value.endsWith("%");
        return !lengthPattern.test(value) || (!percent && !numericList.test(value)) ||
          !finiteNumbers(value, percent ? 200 : 2);
      }))) {
      report("滤镜范围、数量或图元超出静态预览限制。");
      return undefined;
    }
    if (tag === "pattern") {
      const units = element.getAttribute("patternUnits") === "userSpaceOnUse";
      const tooSmall = ["width", "height"].some((key) => {
        const value = element.getAttribute(key);
        if (value === null) return !element.hasAttribute("href") && !element.hasAttributeNS(XLINK, "href");
        return !/^(?:[0-9]*\.)?[0-9]+%?$/.test(value) ||
          parseFloat(value) < (value.endsWith("%") ? 2 : units ? 4 : 0.02);
      });
      if (tooSmall || element.hasAttribute("patternTransform")) {
        report("已省略平铺间距过小或带复杂变换的图案。");
        return undefined;
      }
    }
    if (tag === "use" && ++uses > 250) overLimit = true;
    const node: RenderNode = { tag, attrs: new Map(), links: new Set(), children: [] };
    for (const attr of element.attributes) {
      const key = attr.localName;
      const value = attr.value.trim();
      if (attr.namespaceURI === "http://www.w3.org/2000/xmlns/") continue;
      if (key === "version" || key === "class") continue;
      if (key === "id" && !attr.namespaceURI && idPattern.test(value)) {
        if (ids.has(value)) { report("存在重复的 SVG ID，静态预览已停用。"); overLimit = true; }
        ids.set(value, node);
        node.attrs.set("id", namespace + "-" + value);
      } else if (key === "href" && (!attr.namespaceURI || attr.namespaceURI === XLINK) &&
        ["use", "linearGradient", "radialGradient", "pattern"].includes(tag) && value.startsWith("#") && idPattern.test(value.slice(1))) {
        node.attrs.set("href", value);
      } else if (key === "style" && !attr.namespaceURI && value.length <= 4000) {
        for (const declaration of value.split(";")) {
          const at = declaration.indexOf(":");
          if (at < 1) continue;
          const name = declaration.slice(0, at).trim();
          const token = declaration.slice(at + 1).trim();
          if (customName.test(name) && fixedColor(token)) { declared.add(name); node.attrs.set(name, token); }
          else if (cssProps.has(name) && token.length <= 250) {
            const safe = safeValue(name, token);
            if (safe !== undefined) node.attrs.set(name, safe);
            else report("静态预览移除了不支持的样式属性 " + name + "。");
          } else report("静态预览移除了不支持的 CSS 声明。");
        }
      } else if (!attr.namespaceURI && value.length <= (key === "d" || key === "points" ? 300_000 : 600)) {
        const safe = safeValue(key, value);
        if (safe !== undefined) {
          if (!node.attrs.has(key)) node.attrs.set(key, safe);
          if (key === "d" || key === "points") paths += value.length;
        } else report("静态预览移除了属性 " + key.slice(0, 40) + "。");
      } else report("静态预览移除了属性 " + key.slice(0, 40) + "。");
    }

    for (const [key, value] of node.attrs) {
      const ref = key === "href" ? value.slice(1) : refPattern.exec(value)?.[2];
      if (ref) node.links.add(ref);
    }
    for (const child of element.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const safe = visit(child as Element);
        if (safe) node.children.push(safe);
      } else if (child.nodeType === Node.PROCESSING_INSTRUCTION_NODE) report("已移除 XML 处理指令。");
      else if (["text", "tspan", "title", "desc"].includes(tag) &&
          (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE)) {
        const body = child.textContent ?? "";
        text += body.length;
        if (text <= 32_000) node.children.push(body);
      }
    }
    return node;
  }

  const tree = visit(root)!;
  info.features = [...used];
  info.colors = [...colors];
  info.variables = [...requested].filter((name) => declared.has(name)).slice(0, 64);
  if (info.variables.length) palette.add("variables");
  if ([...requested].some((name) => !declared.has(name))) report("部分颜色变量没有可识别的内联声明。");
  info.palette = [...palette];
  const box = tree.attrs.get("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box.every(Number.isFinite) && box[2] >= 0.001 && box[3] >= 0.001) {
    info.viewBox = [box[0], box[1], box[2], box[3]];
    info.aspectRatio = box[2] / box[3];
  } else if (tree.attrs.delete("viewBox")) report("根元素的 viewBox 无效或尺寸超出静态预览限制。");
  const width = tree.attrs.get("width");
  const height = tree.attrs.get("height");
  info.width = width;
  info.height = height;
  if (!info.aspectRatio && width && height && /^\d*\.?\d+(?:px)?$/.test(width) && /^\d*\.?\d+(?:px)?$/.test(height) &&
    parseFloat(width) > 0 && parseFloat(height) > 0) info.aspectRatio = parseFloat(width) / parseFloat(height);

  const active = new Set<RenderNode>();
  const expansion = new Map<RenderNode, { total: number; height: number }>();
  const expansionLimit = 24_000;
  function cost(node: RenderNode, depth: number): { total: number; height: number } {
    if (depth > 64 || active.has(node)) return { total: Infinity, height: Infinity };
    const known = expansion.get(node);
    if (known) return known;
    active.add(node);
    let total = 1 + (node.attrs.get("d")?.length ?? 0) / 80 + (node.tag === "filter" ? 30 : 0);
    let height = 1;
    const account = (child: RenderNode) => {
      const result = cost(child, depth + 1);
      total += result.total;
      height = Math.max(height, result.height + 1);
    };
    for (const child of node.children) {
      if (typeof child !== "string") account(child);
      if (total > expansionLimit) break;
    }
    if (total <= expansionLimit) for (const ref of node.links) {
      const target = ids.get(ref);
      if (target) account(target);
      if (total > expansionLimit) break;
    }
    active.delete(node);
    const result = { total, height };
    expansion.set(node, result);
    return result;
  }
  const measured = !overLimit && paths <= 580_000 && text <= 32_000 ? cost(tree, 0) : undefined;
  if (!measured || measured.total > expansionLimit || measured.height > 64) {
    report("SVG 存在循环引用、过深的引用或图形展开超过静态预览上限。");
    return done(null);
  }

  function write(node: RenderNode | string): string {
    if (typeof node === "string") return xml(node);
    const attributes: string[] = [];
    const variables: string[] = [];
    for (const [key, value] of node.attrs) {
      const ref = key === "href" ? value.slice(1) : refPattern.exec(value)?.[2];
      if (ref && !ids.has(ref)) { report("静态预览移除了缺失目标的内部引用。"); continue; }
      if (customName.test(key) || variablePattern.test(value)) { variables.push(key + ":" + value); continue; }
      const result = !ref ? value : key === "href" ? "#" + namespace + "-" + ref : "url(#" + namespace + "-" + ref + ")";
      attributes.push(key + '="' + xml(result) + '"');
    }
    if (variables.length) attributes.push('style="' + xml(variables.join(";")) + '"');
    if (node === tree) {
      attributes.push('xmlns="' + NS + '"');
      // Fixed, bounded intrinsic viewport, preserving the source geometry when dimensions are explicit.
      if (!info.viewBox && width && height && /^\d*\.?\d+(?:px)?$/.test(width) && /^\d*\.?\d+(?:px)?$/.test(height) &&
          parseFloat(width) > 0 && parseFloat(height) > 0) {
        attributes.push('viewBox="0 0 ' + parseFloat(width) + ' ' + parseFloat(height) + '"');
      }
      const rawRatio = info.aspectRatio ?? 2;
      const ratio = Math.max(1 / 20, Math.min(20, rawRatio));
      for (const dimension of ["width", "height"]) {
        const at = attributes.findIndex((attribute) => attribute.startsWith(dimension + "="));
        if (at >= 0) attributes.splice(at, 1);
      }
      attributes.push('width="' + Math.max(1, Math.round(720 * Math.min(1, ratio))) + '"',
        'height="' + Math.max(1, Math.round(720 * Math.min(1, 1 / ratio))) + '"');
    }
    return "<" + node.tag + (attributes.length ? " " + attributes.join(" ") : "") + ">" +
      node.children.map(write).join("") + "</" + node.tag + ">";
  }
  return done(write(tree));
}

export async function prepareSvg(bytes: Uint8Array<ArrayBuffer>) {
  const { info } = deriveSvg(bytes);
  const hash = await hashArtBytes(bytes);
  const source: Extract<ArtSource, { type: "svg" }> = { type: "svg", hash, bytes: bytes.byteLength, info };
  return { source, blob: new Blob([bytes], { type: "image/svg+xml" }) };
}
