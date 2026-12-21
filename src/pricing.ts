/**
 * Built-in price table. USD per one million tokens, standard short-context list price.
 *
 * Sources, checked 2026-12-21 (see docs/PRICING_SOURCES.md):
 *  - Claude: Anthropic's official pricing page.
 *  - GPT and Gemini: several independent price trackers that agree with each other and cite the
 *    official pages. TODO(maintainer): confirm against the official OpenAI and Google pages.
 *  - Rows marked "legacy": prices published while those models were current, not re-checked.
 *
 * Not modeled: cached input, batch discounts, long-context surcharges, hidden reasoning tokens.
 * Pro users can edit every row in the settings tab.
 */
export interface PriceEntry {
  /** Model id. Dots and dashes are treated as equal, and dated suffixes match by prefix. */
  model: string;
  input: number;
  output: number;
  /** YYYY-MM-DD. The row applies to conversations from this date on. */
  from?: string;
}

const row = (model: string, input: number, output: number, from?: string): PriceEntry =>
  from === undefined ? { model, input, output } : { model, input, output, from };

export const DEFAULT_PRICES: readonly PriceEntry[] = [
  // OpenAI
  row("gpt-6.3-astra", 8, 40),
  row("gpt-6.2-astra", 8, 40),
  row("gpt-6.2-sol", 2, 10),
  row("gpt-6.1-sol", 2, 10),
  row("gpt-6.1-terra", 1, 5),
  row("gpt-6-astra", 10, 50),
  row("gpt-6-sol", 2, 10),
  row("gpt-6-luna", 0.1, 0.5),
  row("gpt-5.6-sol", 5, 30),
  row("gpt-5.5-pro", 30, 180),
  row("gpt-5.5", 5, 30),
  row("gpt-5.4-pro", 30, 180),
  row("gpt-5.4-mini", 0.75, 4.5),
  row("gpt-5.2-pro", 21, 168),
  row("gpt-5.2", 1.75, 14),
  row("gpt-4.5", 75, 150),
  row("gpt-4o", 2.5, 10),
  // OpenAI, legacy
  row("gpt-5", 1.25, 10),
  row("gpt-5-mini", 0.25, 2),
  row("gpt-5-nano", 0.05, 0.4),
  row("gpt-4.1", 2, 8),
  row("gpt-4.1-mini", 0.4, 1.6),
  row("gpt-4.1-nano", 0.1, 0.4),
  row("gpt-4o-mini", 0.15, 0.6),
  row("o3", 2, 8),
  row("o4-mini", 1.1, 4.4),
  row("o1", 15, 60),
  row("gpt-4", 30, 60),
  row("gpt-3.5-turbo", 0.5, 1.5),

  // Anthropic
  row("claude-fable-5.2", 8, 40),
  row("claude-fable-5.1", 10, 50),
  row("claude-fable-5", 10, 50),
  row("claude-mythos-5.2", 8, 40),
  row("claude-mythos-5.1", 10, 50),
  row("claude-mythos-5", 10, 50),
  row("claude-opus-5.5", 4, 20),
  row("claude-opus-5", 5, 25),
  row("claude-opus-4.8", 5, 25),
  row("claude-opus-4.7", 5, 25),
  row("claude-opus-4.6", 5, 25),
  row("claude-opus-4.5", 5, 25),
  row("claude-opus-4.1", 15, 75),
  row("claude-opus-4", 15, 75),
  row("claude-sonnet-5.5", 2, 10),
  row("claude-sonnet-5", 2, 10),
  row("claude-sonnet-4.6", 3, 15),
  row("claude-sonnet-4.5", 3, 15),
  row("claude-sonnet-4", 3, 15),
  row("claude-haiku-5.5", 0.1, 0.5), // Prompts over 100k tokens cost more. Not modeled.
  row("claude-haiku-4.5", 1, 5),
  // Anthropic, legacy
  row("claude-3.7-sonnet", 3, 15),
  row("claude-3.5-sonnet", 3, 15),
  row("claude-3.5-haiku", 0.8, 4),
  row("claude-3-opus", 15, 75),
  row("claude-3-sonnet", 3, 15),
  row("claude-3-haiku", 0.25, 1.25),

  // Google. Introductory prices for 3.6 to 3.8 Flash end on 2026-12-31.
  // TODO(maintainer): add the Gemini 4 models once their exact API ids are confirmed.
  row("gemini-3.8-flash", 0.75, 3.75),
  row("gemini-3.8-flash", 1.5, 7.5, "2027-01-01"),
  row("gemini-3.7-flash", 0.75, 3.75),
  row("gemini-3.7-flash", 1.5, 7.5, "2027-01-01"),
  row("gemini-3.6-flash", 0.75, 3.75),
  row("gemini-3.6-flash", 1.5, 7.5, "2027-01-01"),
  row("gemini-3.5-flash", 1.5, 9),
  row("gemini-3.1-pro", 2, 12),
  row("gemini-3-pro", 2, 12),
  row("gemini-3-flash", 0.5, 3),
  // Google, legacy
  row("gemini-2.5-pro", 1.25, 10),
  row("gemini-2.5-flash", 0.3, 2.5),
  row("gemini-2.5-flash-lite", 0.1, 0.4),
  row("gemini-2.0-flash", 0.1, 0.4),
];

/** Used only when an export does not name a model. Notes record that the model was assumed. */
export const DEFAULT_ASSUMED_MODELS = {
  chatgpt: "gpt-6.2-sol",
  claude: "claude-sonnet-5.5",
  gemini: "gemini-3.8-flash",
  local: "",
} as const;

export function normalizeModel(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/^(models|openai|anthropic|google)\//, "")
    .replace(/[.\s_]+/g, "-");
}

/** If one of these is left over after a prefix match, it is a different, differently priced model. */
const VARIANT_WORDS = new Set([
  "mini", "nano", "pro", "lite", "flash", "luna", "sol", "terra", "astra", "opus", "sonnet",
  "haiku", "image", "audio", "realtime", "codex", "turbo",
]);

/** Finds the price for a model, or null. An unknown model is never guessed. */
export function findPrice(
  model: string | undefined,
  prices: readonly PriceEntry[],
  date?: string,
): PriceEntry | null {
  if (!model) return null;
  const wanted = normalizeModel(model);
  let best: PriceEntry | null = null;
  let bestKey = "";
  for (const entry of prices) {
    const key = normalizeModel(entry.model);
    if (key === "") continue;
    if (wanted !== key) {
      if (!wanted.startsWith(`${key}-`)) continue;
      const rest = wanted.slice(key.length + 1).split("-");
      // "claude-opus-4-8" must not match "claude-opus-4": a lone digit is a version number.
      if (/^\d{1,2}$/.test(rest[0] ?? "") || rest.some((word) => VARIANT_WORDS.has(word))) continue;
    }
    if (entry.from !== undefined && (date === undefined || date < entry.from)) continue;
    const better =
      best === null ||
      key.length > bestKey.length ||
      (key === bestKey && (entry.from ?? "") > (best.from ?? ""));
    if (better) {
      best = entry;
      bestKey = key;
    }
  }
  return best;
}
