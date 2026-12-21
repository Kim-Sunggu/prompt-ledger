import type { CostSummary } from "./cost";
import { parsePairs, type PluginSettings } from "./settings";
import type { ChatMessage, Conversation, Role } from "./types";
import { dateParts, fillTemplate, formatInt, formatUsd, isoDate, isoDateTime } from "./utils";

/**
 * Note layout. The %% markers are Obsidian comments and are invisible in reading view:
 *
 *   %%pl-summary%% ... %%pl-summary-end%%   usage box, replaced on update
 *   %%pl-msg:<id>%%                         one per message, used to detect duplicates
 *   %%pl-end%%                              new messages are inserted before this line
 *
 * Everything else belongs to the user and is never rewritten.
 */
const SUMMARY_START = "%%pl-summary%%";
const SUMMARY_END = "%%pl-summary-end%%";
const END_MARKER = "%%pl-end%%";

/** These two are never renamed. The importer depends on them. */
export const ID_PROPERTY = "prompt_ledger_id";
export const LAST_PROPERTY = "prompt_ledger_last";

const USAGE_PROPERTIES = ["model", "mixed_models", "model_assumed", "tokens_in", "tokens_out", "est_cost_usd"] as const;
const RENAMABLE = ["title", "date", "provider", "tags", ...USAGE_PROPERTIES] as const;
export type PropertyName = (typeof RENAMABLE)[number];
export type PropertyNames = Record<PropertyName, string>;

/** Applies the user's property names. Clashing or reserved names are ignored. */
export function propertyNames(settings: PluginSettings, pro: boolean): PropertyNames {
  const names = Object.fromEntries(RENAMABLE.map((name) => [name, name])) as PropertyNames;
  if (!pro) return names;
  const wanted = parsePairs(settings.renameProperties);
  for (const name of RENAMABLE) {
    const target = wanted[name];
    if (!target || target === ID_PROPERTY || target === LAST_PROPERTY) continue;
    if (!Object.values(names).includes(target)) names[name] = target;
  }
  return names;
}

export type Properties = Record<string, string | number | boolean | string[]>;

export function usageProperties(
  conversation: Conversation,
  cost: CostSummary,
  names: PropertyNames,
): Properties {
  const properties: Properties = {
    [names.model]: cost.primaryModel,
    [names.model_assumed]: cost.modelAssumed,
    [names.tokens_in]: cost.tokensIn,
    [names.tokens_out]: cost.tokensOut,
  };
  if (cost.byModel.length > 1) properties[names.mixed_models] = true;
  if (cost.costUsd !== null) properties[names.est_cost_usd] = roundCost(cost.costUsd);
  const last = conversation.messages[conversation.messages.length - 1];
  if (last) properties[LAST_PROPERTY] = last.id;
  return properties;
}

/** Writes new usage values and removes the ones that no longer apply. */
export function applyUsage(
  frontmatter: Record<string, unknown>,
  usage: Properties,
  names: PropertyNames,
): void {
  for (const name of USAGE_PROPERTIES) {
    if (!(names[name] in usage)) delete frontmatter[names[name]];
  }
  Object.assign(frontmatter, usage);
}

export function roundCost(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function templateVars(
  conversation: Conversation,
  cost: CostSummary,
  now: number,
): Record<string, string> {
  return {
    ...dateParts(conversation.createdAt ?? now),
    provider: conversation.provider,
    model: cost.primaryModel,
    title: conversation.title,
  };
}

export interface RenderContext {
  settings: PluginSettings;
  pro: boolean;
  cost: CostSummary;
  now: number;
  /** Provider asset id to vault path, for files that were extracted. */
  assets: ReadonlyMap<string, string>;
}

export function renderNote(conversation: Conversation, context: RenderContext): string {
  const { settings, pro, cost, now } = context;
  const names = propertyNames(settings, pro);
  const vars = templateVars(conversation, cost, now);
  const properties: Properties = {
    [names.title]: conversation.title,
    [names.date]: isoDate(conversation.createdAt ?? now),
    [names.provider]: conversation.provider,
  };
  if (pro) {
    const tags = settings.tagsTemplate
      .split(",")
      .map((tag) => sanitizeTag(fillTemplate(tag, vars)))
      .filter((tag) => tag !== "");
    if (tags.length > 0) properties[names.tags] = tags;
    for (const [name, value] of Object.entries(parsePairs(settings.extraProperties))) {
      if (!(name in properties)) properties[name] = fillTemplate(value, vars);
    }
  }
  Object.assign(properties, usageProperties(conversation, cost, names));
  properties[ID_PROPERTY] = conversation.id;

  const header = pro ? fillTemplate(settings.headerTemplate, vars).trim() : "";
  return [
    renderFrontmatter(properties),
    ...(header ? [header] : []),
    renderSummary(cost),
    renderMessages(conversation.messages, context),
    `${END_MARKER}\n`,
  ].join("\n\n");
}

/** JSON strings are valid YAML, so quoting this way is safe for any title. */
function renderFrontmatter(properties: Properties): string {
  const lines = Object.entries(properties).map(([name, value]) => {
    const key = /^[A-Za-z_][\w-]*$/.test(name) ? name : JSON.stringify(name);
    if (Array.isArray(value)) return [`${key}:`, ...value.map((item) => `  - ${JSON.stringify(item)}`)].join("\n");
    const isDate = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
    return `${key}: ${isDate ? value : JSON.stringify(value)}`;
  });
  return `---\n${lines.join("\n")}\n---`;
}

function sanitizeTag(raw: string): string {
  return raw.trim().replace(/^#/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_/-]/gu, "-");
}

function renderSummary(cost: CostSummary): string {
  const lines = [
    "> [!abstract] Usage estimate",
    `> **Model:** ${cost.byModel.map((item) => item.model).join(", ") || "unknown"}${cost.modelAssumed ? " (assumed, not named in the export)" : ""}`,
    `> **Tokens:** about ${formatInt(cost.tokensIn)} in, ${formatInt(cost.tokensOut)} out`,
    `> **API-equivalent cost:** ${cost.costUsd === null ? "unknown, no price for this model" : `about ${formatUsd(cost.costUsd)}`}`,
  ];
  if (cost.costUsd !== null && cost.unpricedModels.length > 0) {
    lines.push(`> **Not included, no price:** ${cost.unpricedModels.join(", ")}`);
  }
  return `${SUMMARY_START}\n\n${lines.join("\n")}\n\n${SUMMARY_END}`;
}

const CALLOUTS: Record<Role, string> = {
  user: "[!question] User",
  assistant: "[!note] Assistant",
  system: "[!info]- System",
  tool: "[!example]- Tool",
};

export function renderMessages(messages: ChatMessage[], context: RenderContext): string {
  return messages.map((message) => renderMessage(message, context)).join("\n\n");
}

function renderMessage(message: ChatMessage, context: RenderContext): string {
  const time = message.createdAt === null ? "" : ` · ${isoDateTime(message.createdAt)}`;
  const blocks = [`> ${CALLOUTS[message.role]}${time}`];
  if (message.text !== "") blocks.push(quote(makeInert(message.text)));
  for (const attachment of message.attachments) {
    const path = attachment.assetId ? context.assets.get(attachment.assetId) : undefined;
    const label = makeInert(attachment.name).replace(/\s+/g, " ");
    if (path) {
      blocks.push(`>\n> ![[${path}]]`);
    } else if (attachment.extractedText && context.pro && context.settings.extractAttachments) {
      blocks.push(`>\n${quote(`> [!quote]- Attachment: ${label}\n${quote(makeInert(attachment.extractedText))}`)}`);
    } else {
      blocks.push(`>\n> *Attachment: ${label}*`);
    }
  }
  return `%%pl-msg:${message.id}%%\n\n${blocks.join("\n")}`;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** Code block languages that popular plugins run instead of display. */
const RUNNABLE = /^(\s*(?:>\s*)*(?:[-*+]\s+)?(?:`{3,}|~{3,}))[ \t]*(dataviewjs|dataview|js-engine|meta-bind[\w-]*|templater|tasks|button|query|base)\b/gim;

/**
 * Chat logs can contain text written by strangers, for example quoted web pages. This makes sure an
 * imported log is only displayed, never executed by Dataview, Templater, or similar plugins, and
 * that a stray "%%" does not hide the rest of the note.
 */
export function makeInert(text: string): string {
  const safe = text
    .replace(/\r\n?/g, "\n")
    .replace(RUNNABLE, "$1text $2")
    .replace(/<%/g, "< %")
    .replace(/`\$=/g, "` $=");
  let openFence: string | null = null;
  return safe
    .split("\n")
    .map((line) => {
      const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (openFence === null) openFence = fence;
        else if (fence[0] === openFence[0] && fence.length >= openFence.length) openFence = null;
        return line;
      }
      return openFence === null ? line.replace(/%%/g, "%\\%") : line;
    })
    .join("\n");
}

/** Ids of all messages that are still in the note. */
export function messageIdsIn(note: string): Set<string> {
  return new Set([...note.matchAll(/^%%pl-msg:([A-Za-z0-9_-]+)%%[ \t]*$/gm)].map((match) => match[1] ?? ""));
}

/** Inserts text before the end marker, or at the end of the note if the user removed the marker. */
export function appendMessages(note: string, rendered: string): string {
  const index = note.lastIndexOf(`\n${END_MARKER}`);
  if (index === -1) return `${note.trimEnd()}\n\n${rendered}\n\n${END_MARKER}\n`;
  return `${note.slice(0, index).trimEnd()}\n\n${rendered}\n\n${note.slice(index + 1)}`;
}

/** Replaces the usage box. If the user removed it, it stays removed. */
export function replaceSummary(note: string, cost: CostSummary): string {
  const start = note.indexOf(SUMMARY_START);
  const end = note.indexOf(SUMMARY_END, start + 1);
  if (start === -1 || end === -1) return note;
  return note.slice(0, start) + renderSummary(cost) + note.slice(end + SUMMARY_END.length);
}
