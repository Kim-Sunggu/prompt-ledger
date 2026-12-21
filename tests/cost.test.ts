import { describe, expect, it } from "vitest";
import { estimateTokens, summarizeCost, type CostOptions } from "../src/cost";
import { DEFAULT_ASSUMED_MODELS, DEFAULT_PRICES, findPrice } from "../src/pricing";
import { formatPriceTable, parsePriceTable } from "../src/settings";
import { conversation, message } from "./helpers";

const options = (extra: Partial<CostOptions> = {}): CostOptions => ({
  mode: "context",
  prices: [{ model: "test-model", input: 1, output: 10 }],
  assumedModels: { chatgpt: "test-model", claude: "", gemini: "", local: "" },
  ...extra,
});
const words = (tokens: number): string => "abcd".repeat(tokens);

describe("token estimate", () => {
  it("counts ASCII, CJK, and empty text", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a")).toBe(1);
    expect(estimateTokens(words(100))).toBe(100);
    expect(estimateTokens("가나다라마바사아자차")).toBe(8);
  });
});

describe("cost", () => {
  const chat = conversation(
    [
      message("1", "user", words(100)),
      message("2", "assistant", words(50)),
      message("3", "user", words(10)),
      message("4", "assistant", words(20)),
    ],
    { model: "test-model" },
  );

  it("charges the repeated context in context mode", () => {
    const cost = summarizeCost(chat, options());
    expect(cost.tokensIn).toBe(100 + 160);
    expect(cost.tokensOut).toBe(70);
    expect(cost.costUsd).toBeCloseTo((260 * 1 + 70 * 10) / 1e6, 12);
  });

  it("counts every message once in simple mode", () => {
    const cost = summarizeCost(chat, options({ mode: "simple" }));
    expect([cost.tokensIn, cost.tokensOut]).toEqual([110, 70]);
  });

  it("splits usage by model and reports models without a price", () => {
    const mixed = conversation(
      [
        message("1", "user", words(10)),
        message("2", "assistant", words(10), { model: "test-model" }),
        message("3", "assistant", words(5), { model: "mystery" }),
      ],
      { model: undefined },
    );
    const cost = summarizeCost(mixed, options());
    expect(cost.byModel).toHaveLength(2);
    expect(cost.unpricedModels).toEqual(["mystery"]);
    expect(cost.modelAssumed).toBe(false);
    expect(cost.costUsd).toBeCloseTo((10 + 100) / 1e6, 12);
  });

  it("marks an assumed model and returns null when nothing can be priced", () => {
    const unnamed = conversation([message("1", "user", "Hi"), message("2", "assistant", "Yo")], { model: undefined });
    expect(summarizeCost(unnamed, options())).toMatchObject({ primaryModel: "test-model", modelAssumed: true });
    expect(summarizeCost({ ...unnamed, provider: "local" }, options())).toMatchObject({ primaryModel: "unknown", costUsd: null });
  });

  it("counts a question that was never answered once", () => {
    const cost = summarizeCost(conversation([message("1", "user", words(10))], { model: "test-model" }), options());
    expect([cost.tokensIn, cost.tokensOut]).toEqual([10, 0]);
  });
});

describe("price lookup", () => {
  const find = (model: string, date?: string) => findPrice(model, DEFAULT_PRICES, date)?.model;

  it("matches export slugs and dated ids", () => {
    expect(find("gpt-6-2-sol")).toBe("gpt-6.2-sol");
    expect(find("claude-sonnet-4-5-20250929")).toBe("claude-sonnet-4.5");
    expect(find("models/gemini-3.1-pro-preview")).toBe("gemini-3.1-pro");
    expect(find("gpt-4o-2024-08-06")).toBe("gpt-4o");
    expect(find("gpt-5-2-thinking")).toBe("gpt-5.2");
  });

  it("never prices an unknown variant or version as a different model", () => {
    expect(find("gpt-5.5-mini")).toBeUndefined();
    expect(find("claude-opus-4-9")).toBeUndefined();
    expect(find("gpt-4o-audio-preview")).toBeUndefined();
    expect(find("gpt-55")).toBeUndefined();
  });

  it("uses the price that was valid on the day of the conversation", () => {
    expect(findPrice("gemini-3.8-flash", DEFAULT_PRICES, "2026-12-31")?.input).toBe(0.75);
    expect(findPrice("gemini-3.8-flash", DEFAULT_PRICES, "2027-01-01")?.input).toBe(1.5);
  });

  it("has a price for every default assumed model", () => {
    for (const model of Object.values(DEFAULT_ASSUMED_MODELS)) {
      if (model !== "") expect(find(model)).toBe(model);
    }
  });

  it("round-trips the editable table and reports bad lines", () => {
    expect(parsePriceTable(formatPriceTable(DEFAULT_PRICES))).toEqual({ prices: DEFAULT_PRICES, errors: [] });
    const { prices, errors } = parsePriceTable("# note\n\nmy-model, 0, 1.5\nbad, x, 1\nneg, -1, 1\nshort, 1");
    expect(prices).toEqual([{ model: "my-model", input: 0, output: 1.5 }]);
    expect(errors).toHaveLength(3);
  });
});
