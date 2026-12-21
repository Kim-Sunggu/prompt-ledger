import type { ChatAttachment, ChatMessage, Conversation, ParseResult } from "../types";
import { asString, isRecord, nonEmpty, shortHash, toMillis, type Json } from "../utils";
import { assignIds, normalizeRole } from "./common";

/** ChatGPT: conversations.json, an array of conversations that each hold a message tree. */
export function isChatGpt(data: unknown): boolean {
  const list = Array.isArray(data) ? data : [data];
  return list.some((item) => isRecord(item) && isRecord(item.mapping));
}

export function parseChatGpt(data: unknown): ParseResult {
  const list = Array.isArray(data) ? data : [data];
  const conversations: Conversation[] = [];
  const warnings: string[] = [];
  list.forEach((raw: unknown, index) => {
    if (!isRecord(raw) || !isRecord(raw.mapping)) {
      warnings.push(`Skipped ChatGPT record ${index + 1}: no message tree.`);
      return;
    }
    const title = nonEmpty(raw.title) ?? "Untitled chat";
    const messages = readBranch(raw.mapping, asString(raw.current_node));
    if (messages.length === 0) {
      warnings.push(`Skipped "${title}": no readable messages.`);
      return;
    }
    const sourceId = nonEmpty(raw.conversation_id) ?? nonEmpty(raw.id);
    const createdAt = toMillis(raw.create_time) ?? messages[0]?.createdAt ?? null;
    conversations.push({
      id: `chatgpt-${sourceId ?? shortHash(`${title}\n${createdAt ?? ""}\n${messages[0]?.text ?? ""}`)}`,
      provider: "chatgpt",
      title,
      createdAt,
      updatedAt: toMillis(raw.update_time) ?? messages[messages.length - 1]?.createdAt ?? createdAt,
      model: usableModel(raw.default_model_slug),
      messages,
    });
  });
  return { provider: "chatgpt", conversations, warnings };
}

/** "auto" is a router setting, not a model, so it cannot be priced. */
function usableModel(value: unknown): string | undefined {
  const model = nonEmpty(value);
  return model === "auto" ? undefined : model;
}

/** Walks from the selected leaf up to the root. Abandoned, regenerated branches are left out. */
function readBranch(mapping: Json, currentNode: string | undefined): ChatMessage[] {
  let cursor = currentNode && isRecord(mapping[currentNode]) ? currentNode : findLatestLeaf(mapping);
  const visited = new Set<string>();
  const messages: (Omit<ChatMessage, "id"> & { id?: string })[] = [];
  while (cursor !== undefined && !visited.has(cursor)) {
    visited.add(cursor);
    const node: unknown = mapping[cursor];
    if (!isRecord(node)) break;
    const message = readMessage(node.message);
    if (message) messages.push(message);
    cursor = asString(node.parent);
  }
  return assignIds(messages.reverse());
}

function findLatestLeaf(mapping: Json): string | undefined {
  let best: string | undefined;
  let bestTime = -1;
  for (const [id, node] of Object.entries(mapping)) {
    if (!isRecord(node) || (Array.isArray(node.children) && node.children.length > 0)) continue;
    const time = (isRecord(node.message) ? toMillis(node.message.create_time) : null) ?? 0;
    if (time > bestTime) {
      best = id;
      bestTime = time;
    }
  }
  return best;
}

function readMessage(raw: unknown): (Omit<ChatMessage, "id"> & { id?: string }) | null {
  if (!isRecord(raw)) return null;
  const role = normalizeRole(isRecord(raw.author) ? raw.author.role : undefined);
  if (role === null) return null;
  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  if (metadata.is_visually_hidden_from_conversation === true) return null;
  const { text, attachments } = readContent(raw.content);
  if (Array.isArray(metadata.attachments)) {
    for (const item of metadata.attachments) {
      if (!isRecord(item)) continue;
      const assetId = nonEmpty(item.id);
      const name = nonEmpty(item.name) ?? assetId;
      if (!name) continue;
      const known = attachments.find((a) => a.assetId !== undefined && a.assetId === assetId);
      if (known) known.name = name;
      else attachments.push({ name, assetId });
    }
  }
  if (text.trim() === "" && attachments.length === 0) return null;
  return {
    id: nonEmpty(raw.id),
    role,
    // Web search answers contain invisible citation markers that are useless outside ChatGPT.
    text: text.replace(/\ue200[^\ue201]*\ue201/g, "").trim(),
    createdAt: toMillis(raw.create_time),
    model: role === "assistant" ? usableModel(metadata.model_slug) : undefined,
    attachments,
  };
}

function readContent(raw: unknown): { text: string; attachments: ChatAttachment[] } {
  const attachments: ChatAttachment[] = [];
  if (!isRecord(raw)) return { text: "", attachments };
  const type = asString(raw.content_type) ?? "text";
  // Internal reasoning and custom-instruction records are not part of the visible conversation.
  if (["thoughts", "reasoning_recap", "user_editable_context", "model_editable_context"].includes(type)) {
    return { text: "", attachments };
  }
  const chunks: string[] = [];
  if (Array.isArray(raw.parts)) {
    for (const part of raw.parts) {
      if (typeof part === "string") {
        chunks.push(part);
      } else if (isRecord(part)) {
        const text = asString(part.text);
        if (text) chunks.push(text);
        // "file-service://file-abc" or "sediment://file_abc"
        const assetId = asString(part.asset_pointer)?.replace(/^[a-z-]+:\/\//, "");
        if (assetId) attachments.push({ name: assetId, assetId });
      }
    }
  }
  const text = asString(raw.text) ?? asString(raw.result);
  if (text) {
    const language = asString(raw.language);
    const isCode = type === "code" || type === "execution_output";
    chunks.push(isCode ? fence(text, language && language !== "unknown" ? language : "") : text);
  }
  return { text: chunks.filter((chunk) => chunk !== "").join("\n\n"), attachments };
}

function fence(text: string, language: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${language}\n${text}\n${ticks}`;
}
