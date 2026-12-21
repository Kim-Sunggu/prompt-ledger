import type { CostMode } from "./cost";
import { DEFAULT_ASSUMED_MODELS, DEFAULT_PRICES, type PriceEntry } from "./pricing";
import type { Provider } from "./types";
import { asString, isRecord } from "./utils";

export interface PluginSettings {
  // Free
  importFolder: string;
  costMode: CostMode;
  assumedModels: Record<Provider, string>;
  // License
  deviceLabel: string;
  /** Only used when Obsidian's keychain is not available. */
  licenseKeyFallback: string;
  // Pro
  folderTemplate: string;
  fileNameTemplate: string;
  headerTemplate: string;
  tagsTemplate: string;
  /** One "name: new name" pair per line. */
  renameProperties: string;
  /** One "name: value" pair per line. */
  extraProperties: string;
  extractAttachments: boolean;
  attachmentsFolder: string;
  reportsFolder: string;
  monthlyBudgetUsd: number;
  /** null means the built-in table, so price updates in new versions reach the user. */
  customPrices: PriceEntry[] | null;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  importFolder: "AI chats",
  costMode: "context",
  assumedModels: { ...DEFAULT_ASSUMED_MODELS },
  deviceLabel: "",
  licenseKeyFallback: "",
  folderTemplate: "{provider}/{YYYY}/{MM}",
  fileNameTemplate: "{YYYY}-{MM}-{DD} {title}",
  headerTemplate: "",
  tagsTemplate: "ai-chat/{provider}",
  renameProperties: "",
  extraProperties: "",
  extractAttachments: true,
  attachmentsFolder: "AI chats/attachments",
  reportsFolder: "AI chats/reports",
  monthlyBudgetUsd: 0,
  customPrices: null,
};

/** Merges stored data over the defaults. Values with the wrong type are ignored. */
export function loadSettings(raw: unknown): PluginSettings {
  const settings: PluginSettings = {
    ...DEFAULT_SETTINGS,
    assumedModels: { ...DEFAULT_SETTINGS.assumedModels },
  };
  if (!isRecord(raw)) return settings;
  const target = settings as unknown as Record<string, unknown>;
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (key === "assumedModels" || key === "customPrices" || key === "costMode") continue;
    if (typeof raw[key] === typeof fallback) target[key] = raw[key];
  }
  if (raw.costMode === "simple" || raw.costMode === "context") settings.costMode = raw.costMode;
  if (isRecord(raw.assumedModels)) {
    for (const provider of ["chatgpt", "claude", "gemini", "local"] as const) {
      settings.assumedModels[provider] =
        asString(raw.assumedModels[provider]) ?? settings.assumedModels[provider];
    }
  }
  if (Array.isArray(raw.customPrices)) {
    settings.customPrices = raw.customPrices.filter(isPriceEntry);
  }
  if (!(settings.monthlyBudgetUsd >= 0)) settings.monthlyBudgetUsd = 0;
  return settings;
}

function isPriceEntry(item: unknown): item is PriceEntry {
  return (
    isRecord(item) &&
    typeof item.model === "string" &&
    isPrice(item.input) &&
    isPrice(item.output) &&
    (item.from === undefined || typeof item.from === "string")
  );
}

function isPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Custom prices are a Pro feature. Without Pro the built-in table is used. */
export function activePrices(settings: PluginSettings, pro: boolean): readonly PriceEntry[] {
  return pro && settings.customPrices ? settings.customPrices : DEFAULT_PRICES;
}

export function formatPriceTable(prices: readonly PriceEntry[]): string {
  return prices
    .map((p) => [p.model, p.input, p.output, ...(p.from ? [p.from] : [])].join(", "))
    .join("\n");
}

/** Parses "model, input, output[, from]" lines. Blank lines and lines starting with # are skipped. */
export function parsePriceTable(text: string): { prices: PriceEntry[]; errors: string[] } {
  const prices: PriceEntry[] = [];
  const errors: string[] = [];
  text.split("\n").forEach((line, index) => {
    if (line.trim() === "" || line.trim().startsWith("#")) return;
    const [model = "", input = "", output = "", from = ""] = line.split(",").map((cell) => cell.trim());
    const entry: PriceEntry = { model, input: Number(input), output: Number(output) };
    const valid =
      model !== "" && input !== "" && output !== "" && isPrice(entry.input) && isPrice(entry.output) &&
      (from === "" || /^\d{4}-\d{2}-\d{2}$/.test(from));
    if (!valid) {
      errors.push(`Line ${index + 1}: use "model, input price, output price" with an optional start date.`);
      return;
    }
    if (from !== "") entry.from = from;
    prices.push(entry);
  });
  return { prices, errors };
}

export function parsePairs(text: string): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^\s*([^:]+?)\s*:\s*(.+?)\s*$/.exec(line);
    if (match?.[1] && match[2]) pairs[match[1]] = match[2];
  }
  return pairs;
}
