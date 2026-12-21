import type { ChatMessage, Role } from "../types";
import { safeId, shortHash } from "../utils";

export function normalizeRole(raw: unknown): Role | null {
  if (typeof raw !== "string") return null;
  switch (raw.trim().toLowerCase()) {
    case "user":
    case "human":
    case "you":
    case "me":
      return "user";
    case "assistant":
    case "model":
    case "ai":
    case "bot":
    case "chatgpt":
    case "claude":
    case "gemini":
      return "assistant";
    case "system":
    case "developer":
      return "system";
    case "tool":
    case "function":
      return "tool";
    default:
      return null;
  }
}

/**
 * Gives ids to messages that have none, based on content rather than position, so the same message
 * keeps its id when the user exports the conversation again with more messages.
 */
export function assignIds(messages: (Omit<ChatMessage, "id"> & { id?: string })[]): ChatMessage[] {
  const seen = new Map<string, number>();
  return messages.map((message) => {
    const base = message.id ? safeId(message.id) : `c${shortHash(`${message.role}\n${message.text}`)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { ...message, id: count === 0 ? base : `${base}-${count}` };
  });
}

/** Converts simple HTML to Markdown without a DOM. The plugin itself injects Obsidian's converter. */
export function basicHtmlToMarkdown(html: string): string {
  const entities: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  };
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<pre[^>]*>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi, "\n\n```\n$1\n```\n\n")
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, body: string) =>
      `\n\n${"#".repeat(Number(level))} ${body}\n\n`)
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|ul|ol|table|tr|blockquote)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (match, name: string) => entities[name.toLowerCase()] ?? match)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
