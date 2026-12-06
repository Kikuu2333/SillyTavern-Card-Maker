import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: true, breaks: true });
const renderFence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const { info, content } = tokens[index];
  const language = info.trim().toLowerCase().split(/\s+/, 1)[0];
  if (language === "html" || language === "htm" || !language && /^\s*<(?:!doctype|html|body|style|div|section|details|table)\b/i.test(content)) {
    return content + "\n";
  }
  if (language === "css") return "<style>" + content + "</style>\n";
  return renderFence(tokens, index, options, env, renderer);
};

self.onmessage = ({ data }: MessageEvent<string>) => {
  try {
    self.postMessage({ html: markdown.render(data) });
  } catch (reason) {
    self.postMessage({ error: reason instanceof Error ? reason.message : String(reason) });
  }
};
