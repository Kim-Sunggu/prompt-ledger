import { ParseError, type ParseOptions, type ParseResult } from "../types";
import { isChatGpt, parseChatGpt } from "./chatgpt";
import { isClaude, parseClaude } from "./claude";
import { isGemini, parseGemini } from "./gemini";
import { parseLocalJson } from "./localJson";
import { parseLocalMarkdown } from "./localMarkdown";

/** Detects the format and parses it. Throws ParseError when nothing usable was found. */
export function parseLog(source: string, options: ParseOptions = {}): ParseResult {
  if (source.trim() === "") throw new ParseError("The file is empty.");
  const name = options.fileName?.toLowerCase() ?? "";
  if (/\.html?$/.test(name)) {
    throw new ParseError(
      "HTML exports are not supported. For Gemini, open Google Takeout, choose My Activity, and set the format to JSON.",
    );
  }
  const looksLikeJson = /^\uFEFF?\s*[[{]/.test(source);
  if (/\.(md|markdown|txt)$/.test(name) || (!name.endsWith(".json") && !looksLikeJson)) {
    return parseLocalMarkdown(source, options);
  }

  let data: unknown;
  try {
    data = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new ParseError("The file is not valid JSON. It may be incomplete. Try exporting it again.");
  }
  const result = isChatGpt(data)
    ? parseChatGpt(data)
    : isClaude(data)
      ? parseClaude(data)
      : isGemini(data)
        ? parseGemini(data, options)
        : parseLocalJson(data, options);
  if (result.conversations.length === 0) {
    throw new ParseError(`No conversations found. ${result.warnings.slice(0, 3).join(" ")}`.trim());
  }
  return result;
}
