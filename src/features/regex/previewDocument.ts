import createDOMPurify from "dompurify";

const sanitizer = createDOMPurify();
const blockedTags = [
  "script", "noscript", "base", "link", "meta", "iframe", "frame", "frameset", "object", "embed",
  "applet", "form", "input", "button", "textarea", "select", "video", "audio", "source", "track", "template",
];
const blockedAttributes = ["href", "xlink:href", "target", "ping", "srcset", "action", "formaction", "background", "autofocus", "is"];
const localRaster = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
sanitizer.addHook("uponSanitizeAttribute", (_node, data) => {
  if (data.attrName === "src" && !localRaster.test(data.attrValue)) data.keepAttr = false;
});

const policy = [
  "default-src 'none'", "style-src 'unsafe-inline'", "img-src data:", "script-src 'none'", "connect-src 'none'",
  "font-src 'none'", "object-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'",
].join("; ");

export function sanitizePreview(html: string) {
  // Template DOM stays inert while the scrubber reads it. Only scrubbed markup enters the sandbox.
  const inert = document.createElement("template");
  inert.innerHTML = "<main>" + html + "</main>";
  const content = inert.content.ownerDocument.createElement("main");
  content.append(inert.content);
  const body = sanitizer.sanitize(content, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: blockedTags,
    FORBID_ATTR: blockedAttributes,
    ALLOW_DATA_ATTR: false,
  });
  return { body, blocked: sanitizer.removed.length, cssUrls: /(?:url\s*\(|@import\b)/i.test(body) };
}

export function previewDocument(body: string, theme: "light" | "dark"): string {
  const [background, foreground] = theme === "dark" ? ["#15171d", "#f0f1f5"] : ["#fff", "#25252a"];
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>body{margin:0;padding:16px;overflow-wrap:anywhere;line-height:1.5;font-family:system-ui,sans-serif;' +
    "background:" + background + ";color:" + foreground + "}img{max-width:100%}pre{overflow:auto}</style>" +
    "</head><body>" + body + "</body></html>";
}
