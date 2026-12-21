import { ParseError, type ChatMessage, type ParseOptions, type ParseResult, type Role } from "../types";
import { shortHash, toMillis } from "../utils";
import { assignIds, normalizeRole } from "./common";

const NAMES = "User|Human|You|Me|Assistant|ChatGPT|Claude|Gemini|AI|Model|System|Tool";
/** "## User", "### ChatGPT said:", "# Human - 2026-01-02" */
const HEADING = new RegExp(`^#{1,6}\\s+\\**(${NAMES})\\**(?:\\s+said)?\\s*(?::.*|[-\\u2013\\u2014(].*)?$`, "i");
/** "**User:** text", "**Assistant**" */
const BOLD = new RegExp(`^\\*\\*(${NAMES})(?:\\s+said)?\\s*(?::\\*\\*|\\*\\*\\s*:?)\\s*(.*)$`, "i");
/** "User: text". Case-sensitive, because "you: ..." is common in prose. */
const PLAIN = new RegExp(`^(${NAMES}):\\s*(.*)$`);

export function parseLocalMarkdown(source: string, options: ParseOptions = {}): ParseResult {
  const { meta, body } = splitFrontmatter(source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
  if (meta.prompt_ledger_id) {
    throw new ParseError("This note was created by PromptLedger, so there is nothing to import.");
  }
  const lines = body.split("\n");
  // Use the strictest marker style that finds a real exchange, so prose is not split by accident.
  const parsed = [HEADING, BOLD, PLAIN]
    .map((marker) => splitByMarker(lines, marker))
    .find((messages) => new Set(messages.map((message) => message.role)).size >= 2);
  if (!parsed) {
    throw new ParseError(
      'No conversation found. Mark each turn with a heading such as "## User" and "## Assistant", or with "User:" and "Assistant:".',
    );
  }
  const messages = assignIds(parsed);
  const heading = /^#\s+(.+)$/m.exec(lines.slice(0, 5).join("\n"))?.[1]?.trim();
  const title =
    meta.title ??
    (heading && !HEADING.test(`# ${heading}`) ? heading : undefined) ??
    options.fileName?.replace(/\.[^.]+$/, "") ??
    "Local chat";
  const createdAt = toMillis(meta.date ?? meta.created);
  return {
    provider: "local",
    conversations: [
      {
        id: `local-${shortHash(`${title}\n${messages[0]?.text ?? ""}`)}`,
        provider: "local",
        title,
        createdAt,
        updatedAt: createdAt,
        model: meta.model,
        messages,
      },
    ],
    warnings: [],
  };
}

function splitByMarker(lines: string[], marker: RegExp): (Omit<ChatMessage, "id">)[] {
  const messages: { role: Role; lines: string[] }[] = [];
  let openFence: string | null = null;
  for (const line of lines) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (openFence === null) openFence = fence;
      else if (fence[0] === openFence[0] && fence.length >= openFence.length) openFence = null;
    }
    const match = openFence === null && !fence ? marker.exec(line) : null;
    const role = match ? normalizeRole(match[1]) : null;
    if (match && role) {
      messages.push({ role, lines: match[2] ? [match[2]] : [] });
    } else {
      messages[messages.length - 1]?.lines.push(line);
    }
  }
  return messages
    .map((message) => ({
      role: message.role,
      text: message.lines.join("\n").trim(),
      createdAt: null,
      attachments: [],
    }))
    .filter((message) => message.text !== "");
}

/** Reads only flat "key: value" pairs. That is all the importer needs, so no YAML parser is bundled. */
function splitFrontmatter(source: string): { meta: Record<string, string>; body: string } {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  if (!match) return { meta: {}, body: source };
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.+)$/.exec(line);
    if (pair?.[1] && pair[2]) meta[pair[1]] = pair[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { meta, body: source.slice(match[0].length) };
}
