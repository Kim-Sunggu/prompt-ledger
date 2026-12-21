import type { ChatAttachment, ChatMessage, Conversation, ParseResult } from "../types";
import { asString, isRecord, nonEmpty, shortHash, toMillis, type Json } from "../utils";
import { assignIds, normalizeRole } from "./common";

type Draft = Omit<ChatMessage, "id"> & { id?: string };

/** Claude: conversations.json, an array of conversations with a chat_messages list. */
export function isClaude(data: unknown): boolean {
  const list = Array.isArray(data) ? data : [data];
  return list.some((item) => isRecord(item) && Array.isArray(item.chat_messages));
}

export function parseClaude(data: unknown): ParseResult {
  const list = Array.isArray(data) ? data : [data];
  const conversations: Conversation[] = [];
  const warnings: string[] = [];
  list.forEach((raw: unknown, index) => {
    if (!isRecord(raw) || !Array.isArray(raw.chat_messages)) {
      warnings.push(`Skipped Claude record ${index + 1}: no chat_messages list.`);
      return;
    }
    const title = nonEmpty(raw.name) ?? "Untitled chat";
    const drafts: Draft[] = [];
    for (const item of selectBranch(raw.chat_messages, asString(raw.current_leaf_message_uuid))) {
      const message = readMessage(item);
      if (message) drafts.push(message);
    }
    const messages = assignIds(drafts);
    if (messages.length === 0) {
      warnings.push(`Skipped "${title}": no readable messages.`);
      return;
    }
    const createdAt = toMillis(raw.created_at) ?? messages[0]?.createdAt ?? null;
    conversations.push({
      id: `claude-${nonEmpty(raw.uuid) ?? shortHash(`${title}\n${createdAt ?? ""}\n${messages[0]?.text ?? ""}`)}`,
      provider: "claude",
      title,
      createdAt,
      updatedAt: toMillis(raw.updated_at) ?? messages[messages.length - 1]?.createdAt ?? createdAt,
      model: nonEmpty(raw.model),
      messages,
    });
  });
  return { provider: "claude", conversations, warnings };
}

/** Follows parent links when the export names the current leaf. Otherwise keeps the file order. */
function selectBranch(items: unknown[], leaf: string | undefined): Json[] {
  const records = items.filter(isRecord);
  if (!leaf) return records;
  const byId = new Map(records.map((item) => [asString(item.uuid), item]));
  const branch: Json[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined = leaf;
  while (cursor !== undefined && !visited.has(cursor)) {
    visited.add(cursor);
    const item = byId.get(cursor);
    if (!item) break;
    branch.push(item);
    cursor = asString(item.parent_message_uuid);
  }
  return branch.length > 0 ? branch.reverse() : records;
}

function readMessage(raw: Json): Draft | null {
  const role = normalizeRole(raw.sender ?? raw.role);
  if (role === null) return null;
  const text = readText(raw);
  const attachments: ChatAttachment[] = [];
  for (const key of ["attachments", "files", "files_v2"]) {
    const list = raw[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isRecord(item)) continue;
      const name = nonEmpty(item.file_name) ?? nonEmpty(item.file_uuid);
      if (!name || attachments.some((known) => known.name === name)) continue;
      attachments.push({ name, extractedText: nonEmpty(item.extracted_content) });
    }
  }
  if (text === "" && attachments.length === 0) return null;
  return {
    id: nonEmpty(raw.uuid),
    role,
    text,
    createdAt: toMillis(raw.created_at),
    model: role === "assistant" ? nonEmpty(raw.model) : undefined,
    attachments,
  };
}

/** Newer exports keep the text in content blocks. Older ones only have the top-level text field. */
function readText(raw: Json): string {
  if (Array.isArray(raw.content)) {
    const blocks: string[] = [];
    for (const block of raw.content) {
      if (isRecord(block) && block.type === "text") {
        const text = nonEmpty(block.text);
        if (text) blocks.push(text);
      }
    }
    if (blocks.length > 0) return blocks.join("\n\n");
  }
  return nonEmpty(raw.text) ?? "";
}
