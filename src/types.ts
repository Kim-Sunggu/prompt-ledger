/** Shared, platform-independent types. Nothing in this file may import from "obsidian". */

export type Provider = "chatgpt" | "claude" | "gemini" | "local";
export type Role = "user" | "assistant" | "system" | "tool";

export interface ChatAttachment {
  /** Display name, or the provider's asset id when no name was exported. */
  name: string;
  /** Provider asset id used to find the binary inside an export archive. */
  assetId?: string;
  /** Text the provider already extracted from the file (Claude exports include this). */
  extractedText?: string;
}

export interface ChatMessage {
  /** Stable id. Comes from the export when present, otherwise from a content hash. */
  id: string;
  role: Role;
  text: string;
  /** Epoch milliseconds, or null when the export has no timestamp. */
  createdAt: number | null;
  model?: string;
  attachments: ChatAttachment[];
}

export interface Conversation {
  /** Stable id, prefixed with the provider. */
  id: string;
  provider: Provider;
  title: string;
  createdAt: number | null;
  updatedAt: number | null;
  /** Conversation-level model, if the export names one. */
  model?: string;
  messages: ChatMessage[];
}

export interface ParseResult {
  provider: Provider;
  conversations: Conversation[];
  /** Non-fatal problems, such as records that were skipped because they were damaged. */
  warnings: string[];
}

/** Raised when a file as a whole cannot be used. The message is safe to show to the user. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}

export interface ParseOptions {
  fileName?: string;
  /** Injected so the plugin can use Obsidian's converter while tests stay offline and DOM-free. */
  htmlToMarkdown?: (html: string) => string;
}
