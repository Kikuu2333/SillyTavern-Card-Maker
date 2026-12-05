import type { ChatRequestOptions, ChatTurn } from "../../ai/chat";
import type { ChatMessage } from "./useChat";

export function createAttachmentMessage(id: string, name: string, text: string): ChatMessage {
  return { id, role: "user", type: "file", content: name, contentData: text };
}

/** 显示消息 → API 请求消息：附件气泡替换为注入内容的文本 */
export function toRequestMessages(messages: Pick<ChatMessage, "role" | "content" | "type" | "contentData">[]): ChatTurn[] {
  return messages.map((m) =>
    m.type === "file"
      ? {
          role: "user" as const,
          content: `【附件 ${m.content}】\n${m.contentData ?? ""}`,
        }
      : { role: m.role, content: m.content },
  );
}

/** 分类标记只用于本轮请求；历史附件的原文仍按原位置发送。 */
export function classifyRequestMessages(
  messages: Parameters<typeof toRequestMessages>[0],
  currentStart: number,
): ChatRequestOptions["messages"] {
  return toRequestMessages(messages).map(({ role, content }, i) => ({
    role,
    content: [{
      category: messages[i].type === "file" ? "attachment" : i >= currentStart && role === "user" ? "input" : "history",
      text: content,
    }],
  }));
}
