import type { ChatMessage, Conversation, ParseOptions, ParseResult } from "../types";
import { asString, isRecord, nonEmpty, shortHash, toMillis, type Json } from "../utils";
import { assignIds, normalizeRole } from "./common";

type Draft = Omit<ChatMessage, "id"> & { id?: string };

/**
 * Generic JSON: { title?, model?, messages: [{ role, content }] }, a list of those, a bare list of
 * messages, or Open WebUI's { chat: { title, messages } } wrapper.
 */
export function parseLocalJson(data: unknown, options: ParseOptions = {}): ParseResult {
  const warnings: string[] = [];
  const conversations: Conversation[] = [];
  const fallbackTitle = options.fileName?.replace(/\.[^.]+$/, "") ?? "Local chat";
  const isBareList =
    Array.isArray(data) && data.some((item) => isRecord(item) && normalizeRole(item.role) !== null);
  const list: unknown[] = isBareList ? [{ messages: data }] : Array.isArray(data) ? data : [data];

  list.forEach((item: unknown, index) => {
    const source = isRecord(item) && isRecord(item.chat) ? { ...item, ...item.chat } : item;
    if (!isRecord(source) || !Array.isArray(source.messages)) {
      warnings.push(`Skipped record ${index + 1}: no messages list.`);
      return;
    }
    const title = nonEmpty(source.title) ?? (list.length > 1 ? `${fallbackTitle} ${index + 1}` : fallbackTitle);
    const drafts = source.messages
      .filter(isRecord)
      .map(readMessage)
      .filter((draft): draft is Draft => draft !== null);
    const messages = assignIds(drafts);
    if (messages.length === 0) {
      warnings.push(`Skipped "${title}": no readable messages.`);
      return;
    }
    const createdAt =
      toMillis(source.created_at ?? source.create_time ?? source.timestamp) ?? messages[0]?.createdAt ?? null;
    conversations.push({
      id: `local-${nonEmpty(source.id) ?? shortHash(`${title}\n${messages[0]?.text ?? ""}`)}`,
      provider: "local",
      title,
      createdAt,
      updatedAt: toMillis(source.updated_at) ?? messages[messages.length - 1]?.createdAt ?? createdAt,
      model: nonEmpty(source.model),
      messages,
    });
  });
  return { provider: "local", conversations, warnings };
}

function readMessage(raw: Json): Draft | null {
  const role = normalizeRole(raw.role ?? raw.sender);
  if (role === null) return null;
  const text = readContent(raw.content ?? raw.text).trim();
  if (text === "") return null;
  return {
    id: nonEmpty(raw.id),
    role,
    text,
    createdAt: toMillis(raw.created_at ?? raw.timestamp ?? raw.create_time),
    model: role === "assistant" ? nonEmpty(raw.model) : undefined,
    attachments: [],
  };
}

function readContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return "";
  return raw
    .map((part) => (typeof part === "string" ? part : isRecord(part) ? (asString(part.text) ?? "") : ""))
    .filter((part) => part !== "")
    .join("\n\n");
}
