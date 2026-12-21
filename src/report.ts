import { costOf } from "./cost";
import type { NoteInfo, VaultPort } from "./importer";
import { findPrice, type PriceEntry } from "./pricing";
import { ID_PROPERTY, replaceSummary, roundCost, type PropertyName, type PropertyNames } from "./render";
import { asString, formatInt, formatUsd, isoDate } from "./utils";

/** One imported conversation, read from the properties of its note. */
export interface LedgerEntry {
  path: string;
  title: string;
  provider: string;
  model: string;
  /** YYYY-MM-DD, the day the conversation started. */
  date: string;
  tokensIn: number;
  tokensOut: number;
  /** null when no price is known. */
  costUsd: number | null;
  tags: string[];
  /** The conversation used several models. Only the main one is stored in the note. */
  mixedModels: boolean;
  modelAssumed: boolean;
}

/** Reads the ledger straight from note properties, so the notes stay the only source of truth. */
export function readLedger(notes: NoteInfo[], names: PropertyNames): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const { path, frontmatter } of notes) {
    if (typeof frontmatter[ID_PROPERTY] !== "string") continue;
    // Notes imported before a property was renamed still use the default name.
    const get = (name: PropertyName): unknown => frontmatter[names[name]] ?? frontmatter[name];
    const count = (value: unknown): number => (typeof value === "number" && value > 0 ? value : 0);
    const cost = get("est_cost_usd");
    const tags = get("tags");
    entries.push({
      path,
      title: asString(get("title")) ?? path.replace(/^.*\/|\.md$/g, ""),
      provider: asString(get("provider")) ?? "unknown",
      model: asString(get("model")) ?? "unknown",
      date: readDate(get("date")),
      tokensIn: count(get("tokens_in")),
      tokensOut: count(get("tokens_out")),
      costUsd: typeof cost === "number" && cost >= 0 ? cost : null,
      tags: (Array.isArray(tags) ? tags : typeof tags === "string" ? tags.split(/[,\s]+/) : [])
        .filter((tag): tag is string => typeof tag === "string" && tag !== "")
        .map((tag) => tag.replace(/^#/, "")),
      mixedModels: get("mixed_models") === true,
      modelAssumed: get("model_assumed") === true,
    });
  }
  return entries.sort((a, b) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1));
}

function readDate(value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : asString(value);
  return text && /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
}

export type GroupBy = "month" | "model" | "provider" | "tag";

export interface GroupRow {
  key: string;
  conversations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  /** Conversations in this group whose cost is unknown. */
  unpriced: number;
}

export function totalOf(key: string, entries: LedgerEntry[]): GroupRow {
  return {
    key,
    conversations: entries.length,
    tokensIn: entries.reduce((sum, entry) => sum + entry.tokensIn, 0),
    tokensOut: entries.reduce((sum, entry) => sum + entry.tokensOut, 0),
    costUsd: entries.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0),
    unpriced: entries.filter((entry) => entry.costUsd === null).length,
  };
}

/** A conversation with several tags counts in each of them, so tag rows can add up to more than the total. */
export function groupEntries(entries: LedgerEntry[], by: GroupBy): GroupRow[] {
  const groups = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    for (const key of keysOf(entry, by)) {
      const group = groups.get(key);
      if (group) group.push(entry);
      else groups.set(key, [entry]);
    }
  }
  const rows = [...groups].map(([key, group]) => totalOf(key, group));
  return by === "month"
    ? rows.sort((a, b) => (a.key < b.key ? 1 : -1))
    : rows.sort((a, b) => b.costUsd - a.costUsd || b.conversations - a.conversations);
}

function keysOf(entry: LedgerEntry, by: GroupBy): string[] {
  switch (by) {
    case "month":
      return [entry.date.slice(0, 7) || "No date"];
    case "model":
      return [entry.model];
    case "provider":
      return [entry.provider];
    case "tag":
      return entry.tags.length > 0 ? [...new Set(entry.tags)] : ["No tag"];
  }
}

export type PeriodKind = "this-week" | "last-week" | "this-month" | "last-month" | "all";

export interface Period {
  label: string;
  /** Inclusive dates. Empty strings mean no limit. */
  start: string;
  end: string;
}

/** Weeks start on Monday. */
export function resolvePeriod(kind: PeriodKind, now: number): Period {
  const today = new Date(now);
  const day = (year: number, month: number, date: number): string => isoDate(new Date(year, month, date).getTime());
  const [y, m, d] = [today.getFullYear(), today.getMonth(), today.getDate()];
  if (kind === "all") return { label: "All time", start: "", end: "" };
  if (kind === "this-month" || kind === "last-month") {
    const shift = kind === "last-month" ? 1 : 0;
    const start = day(y, m - shift, 1);
    return { label: start.slice(0, 7), start, end: day(y, m - shift + 1, 0) };
  }
  const monday = d - ((today.getDay() + 6) % 7) - (kind === "last-week" ? 7 : 0);
  const start = day(y, m, monday);
  const end = day(y, m, monday + 6);
  return { label: `Week ${start} to ${end}`, start, end };
}

export function inPeriod(entries: LedgerEntry[], period: Period): LedgerEntry[] {
  return entries.filter(
    ({ date }) =>
      (period.start === "" || (date !== "" && date >= period.start)) &&
      (period.end === "" || (date !== "" && date <= period.end)),
  );
}

export interface BudgetStatus {
  spentUsd: number;
  budgetUsd: number;
  exceeded: boolean;
}

/** Compares this month's estimate with the budget. null when no budget is set. */
export function checkBudget(entries: LedgerEntry[], budgetUsd: number, now: number): BudgetStatus | null {
  if (!(budgetUsd > 0)) return null;
  const spentUsd = totalOf("", inPeriod(entries, resolvePeriod("this-month", now))).costUsd;
  return { spentUsd, budgetUsd, exceeded: spentUsd > budgetUsd };
}

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\s+/g, " ");

export function renderMarkdownReport(all: LedgerEntry[], period: Period, now: number, budgetUsd = 0): string {
  const entries = inPeriod(all, period);
  const total = totalOf("Total", entries);
  const lines = [
    `# AI usage report: ${period.label}`,
    "",
    `Created ${isoDate(now)}. Token counts are approximate. Costs are API-equivalent estimates, not invoices.`,
    "",
    `- **Conversations:** ${formatInt(total.conversations)}`,
    `- **Tokens:** about ${formatInt(total.tokensIn)} in, ${formatInt(total.tokensOut)} out`,
    `- **Estimated cost:** ${formatUsd(total.costUsd)}`,
  ];
  if (total.unpriced > 0) lines.push(`- **Without a price:** ${total.unpriced} conversations, not in the total`);
  const isMonth = /^\d{4}-\d{2}$/.test(period.label);
  if (budgetUsd > 0 && isMonth) {
    lines.push(`- **Monthly budget:** ${formatUsd(budgetUsd)}${total.costUsd > budgetUsd ? " (exceeded)" : ""}`);
  }
  for (const [by, heading] of [["model", "By model"], ["provider", "By provider"], ["tag", "By tag"]] as const) {
    lines.push("", `## ${heading}`, "", "| Name | Conversations | Tokens in | Tokens out | Cost |", "| --- | ---: | ---: | ---: | ---: |");
    for (const row of groupEntries(entries, by)) {
      lines.push(
        `| ${cell(row.key)} | ${formatInt(row.conversations)} | ${formatInt(row.tokensIn)} | ${formatInt(row.tokensOut)} | ${formatUsd(row.costUsd)} |`,
      );
    }
  }
  // Links to every conversation, so the report also works as a map of content.
  lines.push("", "## Conversations", "");
  for (const entry of entries) {
    const alias = entry.title.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim() || "Untitled chat";
    const cost = entry.costUsd === null ? "no price" : formatUsd(entry.costUsd);
    lines.push(`- ${entry.date || "No date"} [[${entry.path.replace(/\.md$/, "")}|${alias}]] (${cell(entry.model)}, ${cost})`);
  }
  return `${lines.join("\n")}\n`;
}

export function renderCsvReport(all: LedgerEntry[], period: Period): string {
  const header = ["date", "title", "provider", "model", "tokens_in", "tokens_out", "est_cost_usd", "tags", "path"];
  const rows = inPeriod(all, period).map((entry) => [
    entry.date, entry.title, entry.provider, entry.model, entry.tokensIn, entry.tokensOut,
    entry.costUsd ?? "", entry.tags.join(" "), entry.path,
  ]);
  // The byte order mark makes Excel read UTF-8, so Korean and Japanese titles stay readable.
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** Quotes a cell. A leading formula character is defused, because titles may come from anywhere. */
function csvCell(value: string | number): string {
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Prices one entry with the current table. null when the model has no price. */
export function repriceEntry(entry: LedgerEntry, prices: readonly PriceEntry[]): number | null {
  const price = findPrice(entry.model, prices, entry.date || undefined);
  return price ? costOf(entry.tokensIn, entry.tokensOut, price) : null;
}

export interface RecalculateResult {
  updated: number;
  /** Notes with several models. They are priced again when the conversation is imported again. */
  skipped: number;
}

/** Applies the current price table to notes that were imported earlier. */
export async function recalculateCosts(
  vault: VaultPort,
  names: PropertyNames,
  prices: readonly PriceEntry[],
): Promise<RecalculateResult> {
  const result: RecalculateResult = { updated: 0, skipped: 0 };
  for (const entry of readLedger(vault.listNotes(), names)) {
    if (entry.mixedModels) {
      result.skipped++;
      continue;
    }
    const exact = repriceEntry(entry, prices);
    const costUsd = exact === null ? null : roundCost(exact);
    if (costUsd === entry.costUsd) continue;
    const { model, tokensIn, tokensOut } = entry;
    await vault.processFrontmatter(entry.path, (frontmatter) => {
      const key = "est_cost_usd" in frontmatter ? "est_cost_usd" : names.est_cost_usd;
      if (costUsd === null) delete frontmatter[key];
      else frontmatter[key] = costUsd;
    });
    await vault.process(entry.path, (note) =>
      replaceSummary(note, {
        tokensIn,
        tokensOut,
        costUsd,
        primaryModel: model,
        modelAssumed: entry.modelAssumed,
        unpricedModels: costUsd === null ? [model] : [],
        byModel: [{ model, tokensIn, tokensOut, costUsd }],
      }),
    );
    result.updated++;
  }
  return result;
}
