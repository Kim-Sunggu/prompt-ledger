import { findPrice, normalizeModel, type PriceEntry } from "./pricing";
import type { Conversation, Provider } from "./types";
import { isoDate } from "./utils";

/**
 * "context": every reply is charged for the whole conversation before it, which is how chat APIs
 *            bill without prompt caching. Upper estimate.
 * "simple":  every message is counted once. Lower estimate.
 */
export type CostMode = "context" | "simple";

export interface CostOptions {
  mode: CostMode;
  prices: readonly PriceEntry[];
  assumedModels: Record<Provider, string>;
}

export interface ModelUsage {
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** null when the model has no row in the price table. */
  costUsd: number | null;
}

export interface CostSummary {
  tokensIn: number;
  tokensOut: number;
  /** Sum over priced models. null when no model could be priced. */
  costUsd: number | null;
  primaryModel: string;
  /** True when at least one reply had no model in the export and the configured default was used. */
  modelAssumed: boolean;
  /** Models without a price. Their tokens are counted but their cost is missing from costUsd. */
  unpricedModels: string[];
  byModel: ModelUsage[];
}

const CJK = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
// eslint-disable-next-line no-control-regex -- matches everything outside ASCII
const OTHER_NON_ASCII = /[^\u0000-\u007f]/g;

/**
 * Approximates the token count without a tokenizer (a real one would add megabytes per vendor).
 * Rule: about 4 ASCII characters per token, 0.8 tokens per CJK character, 0.5 per other character.
 */
export function estimateTokens(text: string): number {
  if (text === "") return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  const nonAscii = (text.match(OTHER_NON_ASCII)?.length ?? 0) - cjk;
  const ascii = text.length - cjk - nonAscii;
  return Math.max(1, Math.ceil(ascii / 4 + cjk * 0.8 + nonAscii * 0.5));
}

export function costOf(tokensIn: number, tokensOut: number, price: PriceEntry): number {
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}

export function summarizeCost(conversation: Conversation, options: CostOptions): CostSummary {
  const usage = new Map<string, { tokensIn: number; tokensOut: number }>();
  const assumed = options.assumedModels[conversation.provider];
  let modelAssumed = false;
  let context = 0; // Tokens of every message so far.
  let pending = 0; // Tokens since the last reply.
  let lastModel = "";

  /** Exports write "gpt-6-2-sol" for "gpt-6.2-sol". One spelling keeps the reports in one row. */
  const spellings = new Map<string, string>();
  const canonical = (model: string): string => {
    let spelling = spellings.get(model);
    if (spelling === undefined) {
      const key = normalizeModel(model);
      spelling = options.prices.find((price) => normalizeModel(price.model) === key)?.model ?? model;
      spellings.set(model, spelling);
    }
    return spelling;
  };

  const add = (name: string, tokensIn: number, tokensOut: number): void => {
    const model = canonical(name);
    const current = usage.get(model) ?? { tokensIn: 0, tokensOut: 0 };
    usage.set(model, {
      tokensIn: current.tokensIn + tokensIn,
      tokensOut: current.tokensOut + tokensOut,
    });
  };

  for (const message of conversation.messages) {
    let tokens = estimateTokens(message.text);
    for (const attachment of message.attachments) {
      tokens += estimateTokens(attachment.extractedText ?? "");
    }
    if (message.role === "assistant") {
      const named = message.model ?? conversation.model;
      if (!named) modelAssumed = true;
      const model = named ?? (assumed || "unknown");
      add(model, options.mode === "context" ? context : pending, tokens);
      lastModel = model;
      pending = 0;
    } else {
      pending += tokens;
    }
    context += tokens;
  }

  // Messages after the last reply were written but never answered. Count them once.
  if (pending > 0) {
    if (lastModel === "") {
      if (!conversation.model) modelAssumed = true;
      lastModel = conversation.model ?? (assumed || "unknown");
    }
    add(lastModel, pending, 0);
  }

  const date = conversation.createdAt === null ? undefined : isoDate(conversation.createdAt);
  const byModel: ModelUsage[] = [...usage].map(([model, tokens]) => {
    const price = findPrice(model, options.prices, date);
    return {
      model,
      ...tokens,
      costUsd: price ? costOf(tokens.tokensIn, tokens.tokensOut, price) : null,
    };
  });
  byModel.sort((a, b) => b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut));

  const priced = byModel.filter((item) => item.costUsd !== null);
  return {
    tokensIn: byModel.reduce((sum, item) => sum + item.tokensIn, 0),
    tokensOut: byModel.reduce((sum, item) => sum + item.tokensOut, 0),
    costUsd: priced.length === 0 ? null : priced.reduce((sum, item) => sum + (item.costUsd ?? 0), 0),
    primaryModel: byModel[0]?.model ?? "unknown",
    modelAssumed,
    unpricedModels: byModel.filter((item) => item.costUsd === null).map((item) => item.model),
    byModel,
  };
}
