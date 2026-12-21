import type { ChatAttachment, ChatMessage, Conversation, ParseOptions, ParseResult } from "../types";
import { asString, isoDate, isRecord, nonEmpty, shortHash, toMillis, type Json } from "../utils";
import { assignIds, basicHtmlToMarkdown, normalizeRole } from "./common";

type Draft = Omit<ChatMessage, "id"> & { id?: string };

/**
 * Gemini has no single documented conversation export. Four shapes are supported:
 *  1. Google Takeout "My Activity > Gemini Apps" as JSON: a flat list of prompt and response pairs.
 *  2. Google AI Studio prompt files: { runSettings, chunkedPrompt: { chunks } }.
 *  3. Gemini API style: { contents: [{ role, parts: [{ text }] }] }.
 *  4. { conversations: [{ title, messages }] }, seen in some Takeout variants and third-party tools.
 * TODO(maintainer): shapes 1 and 4 come from public reports, not from a Google schema. Re-check them
 * against a fresh Takeout archive before each release.
 */
export function isGemini(data: unknown): boolean {
  if (Array.isArray(data)) return data.some(isActivity);
  if (!isRecord(data)) return false;
  return (
    isRecord(data.chunkedPrompt) || Array.isArray(data.contents) || Array.isArray(data.conversations)
  );
}

function isActivity(item: unknown): boolean {
  if (!isRecord(item) || typeof item.time !== "string" || typeof item.title !== "string") return false;
  const products: unknown[] = Array.isArray(item.products) ? item.products : [];
  // Localized exports use "Gemini Apps", "Gemini-Apps", "Gemini 앱", and so on.
  return [item.header, ...products].some((label) => typeof label === "string" && /gemini|bard/i.test(label));
}

export function parseGemini(data: unknown, options: ParseOptions = {}): ParseResult {
  if (Array.isArray(data)) return parseActivity(data, options);
  const warnings: string[] = [];
  const conversations: Conversation[] = [];
  if (isRecord(data)) {
    const fallbackTitle = options.fileName?.replace(/\.[^.]+$/, "") ?? "Gemini chat";
    if (isRecord(data.chunkedPrompt)) {
      const settings = isRecord(data.runSettings) ? data.runSettings : {};
      const drafts = (Array.isArray(data.chunkedPrompt.chunks) ? data.chunkedPrompt.chunks : [])
        .filter(isRecord)
        .filter((chunk) => chunk.isThought !== true)
        .map((chunk) => readTurn(chunk));
      push(fallbackTitle, undefined, drafts, nonEmpty(settings.model)?.replace(/^models\//, ""));
    } else if (Array.isArray(data.contents)) {
      const drafts = data.contents.filter(isRecord).map((turn) => readTurn(turn));
      push(nonEmpty(data.title) ?? fallbackTitle, undefined, drafts, nonEmpty(data.model));
    } else if (Array.isArray(data.conversations)) {
      data.conversations.forEach((item: unknown, index) => {
        if (!isRecord(item) || !Array.isArray(item.messages)) {
          warnings.push(`Skipped Gemini record ${index + 1}: no messages.`);
          return;
        }
        const drafts = item.messages.filter(isRecord).map((turn) => readTurn(turn));
        const id = nonEmpty(item.id) ?? nonEmpty(item.conversation_id);
        push(nonEmpty(item.title) ?? "Gemini chat", id, drafts, nonEmpty(item.model), item.create_time);
      });
    }
  }
  return { provider: "gemini", conversations, warnings };

  function push(
    title: string,
    id: string | undefined,
    drafts: (Draft | null)[],
    model: string | undefined,
    created?: unknown,
  ): void {
    const messages = assignIds(drafts.filter((draft): draft is Draft => draft !== null));
    if (messages.length === 0) {
      warnings.push(`Skipped "${title}": no readable messages.`);
      return;
    }
    const createdAt = toMillis(created) ?? messages[0]?.createdAt ?? null;
    conversations.push({
      id: `gemini-${id ?? shortHash(`${title}\n${messages[0]?.text ?? ""}`)}`,
      provider: "gemini",
      title,
      createdAt,
      updatedAt: messages[messages.length - 1]?.createdAt ?? createdAt,
      model,
      messages,
    });
  }
}

function readTurn(raw: Json): Draft | null {
  const role = normalizeRole(raw.role ?? raw.author);
  if (role === null) return null;
  const parts: unknown[] = Array.isArray(raw.parts) ? raw.parts : [];
  const text =
    asString(raw.text) ??
    asString(raw.content) ??
    parts
      .map((part) => (isRecord(part) && part.thought !== true ? (asString(part.text) ?? "") : ""))
      .filter((part) => part !== "")
      .join("\n\n");
  if (text.trim() === "") return null;
  return {
    id: nonEmpty(raw.id),
    role,
    text: text.trim(),
    createdAt: toMillis(raw.create_time ?? raw.createTime ?? raw.timestamp),
    attachments: [],
  };
}

/** Prompt prefixes used by Takeout in a few languages. An unknown prefix stays in the prompt. */
const PROMPT_PREFIX = /^(?:Prompted|Said|Eingegebener Prompt:|Prompt:)\s+/i;

/**
 * Takeout usually gives no conversation id, so entries are grouped by id when the URL has one and
 * by local calendar day when it does not.
 */
function parseActivity(items: unknown[], options: ParseOptions): ParseResult {
  const toMarkdown = options.htmlToMarkdown ?? basicHtmlToMarkdown;
  const groups = new Map<string, { title?: string; entries: { time: number; drafts: Draft[] }[] }>();
  let skipped = 0;
  for (const item of items) {
    if (!isActivity(item) || !isRecord(item)) {
      skipped++;
      continue;
    }
    const time = toMillis(item.time);
    const prompt = (asString(item.title) ?? "").replace(PROMPT_PREFIX, "").trim();
    const html = (Array.isArray(item.safeHtmlItem) ? item.safeHtmlItem : [])
      .map((block: unknown) => (isRecord(block) ? (asString(block.html) ?? "") : ""))
      .filter((block) => block !== "")
      .join("\n");
    // Entries without a response are activity records such as "Used Gemini Apps", not chat turns.
    if (time === null || prompt === "" || html === "") {
      skipped++;
      continue;
    }
    const stamp = shortHash(`${asString(item.time) ?? ""}\n${prompt}`);
    const drafts: Draft[] = [
      { id: `${stamp}-q`, role: "user", text: prompt, createdAt: time, attachments: readFiles(item) },
      { id: `${stamp}-a`, role: "assistant", text: toMarkdown(html).trim(), createdAt: time, attachments: [] },
    ];
    const urlId = /\/app\/([A-Za-z0-9_-]{8,})/.exec(asString(item.titleUrl) ?? "")?.[1];
    const key = urlId ?? `day-${isoDate(time)}`;
    const group = groups.get(key) ?? { entries: [] };
    group.entries.push({ time, drafts });
    groups.set(key, group);
  }

  const conversations: Conversation[] = [];
  for (const [key, group] of groups) {
    group.entries.sort((a, b) => a.time - b.time);
    const messages = assignIds(group.entries.flatMap((entry) => entry.drafts));
    const first = messages[0];
    if (!first) continue;
    conversations.push({
      id: `gemini-${key}`,
      provider: "gemini",
      title: key.startsWith("day-") ? "Gemini activity" : firstLine(first.text),
      createdAt: first.createdAt,
      updatedAt: messages[messages.length - 1]?.createdAt ?? first.createdAt,
      messages,
    });
  }
  const warnings = skipped > 0 ? [`Skipped ${skipped} Gemini activity entries without a prompt and response.`] : [];
  return { provider: "gemini", conversations, warnings };
}

function readFiles(item: Json): ChatAttachment[] {
  const files = Array.isArray(item.attachedFiles) ? item.attachedFiles : [];
  return files
    .map((file: unknown) => nonEmpty(file) ?? (isRecord(file) ? nonEmpty(file.name) : undefined))
    .filter((name): name is string => name !== undefined)
    .map((name) => ({ name }));
}

function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? "";
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}
