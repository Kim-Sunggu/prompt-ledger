import { describe, expect, it } from "vitest";
import { ImportService } from "../src/importer";
import { propertyNames } from "../src/render";
import {
  checkBudget, groupEntries, inPeriod, readLedger, recalculateCosts, renderCsvReport, renderMarkdownReport,
  resolvePeriod, type LedgerEntry,
} from "../src/report";
import { DEFAULT_SETTINGS } from "../src/settings";
import { conversation, fakeVault, message } from "./helpers";

const NOW = Date.UTC(2026, 11, 21, 12); // A Monday.
const names = propertyNames(DEFAULT_SETTINGS, false);

const entry = (extra: Partial<LedgerEntry>): LedgerEntry => ({
  path: "AI chats/a.md", title: "A", provider: "chatgpt", model: "gpt-6.2-sol", date: "2026-12-10",
  tokensIn: 1000, tokensOut: 100, costUsd: 1, tags: [], mixedModels: false, modelAssumed: false, ...extra,
});
const entries = [
  entry({ tags: ["work", "ai"] }),
  entry({ path: "b.md", title: "B|[x]", date: "2026-12-21", costUsd: 2.5, tags: ["work"] }),
  entry({ path: "c.md", title: "=1+1", provider: "claude", model: "mystery", date: "2026-11-30", costUsd: null }),
];

describe("ledger", () => {
  it("reads note properties, and ignores other notes and damaged values", () => {
    const ledger = readLedger(
      [
        { path: "x/Chat.md", frontmatter: { prompt_ledger_id: "1", tokens_in: "many", est_cost_usd: -5, tags: "a, #b" } },
        { path: "Other.md", frontmatter: { title: "Not imported" } },
      ],
      names,
    );
    expect(ledger).toEqual([
      entry({ path: "x/Chat.md", title: "Chat", provider: "unknown", model: "unknown", date: "", tokensIn: 0, tokensOut: 0, costUsd: null, tags: ["a", "b"] }),
    ]);
  });

  it("groups by month, model, and tag", () => {
    expect(groupEntries(entries, "month").map((row) => [row.key, row.costUsd, row.unpriced])).toEqual([
      ["2026-12", 3.5, 0],
      ["2026-11", 0, 1],
    ]);
    expect(groupEntries(entries, "model")[0]).toMatchObject({ key: "gpt-6.2-sol", conversations: 2 });
    expect(groupEntries(entries, "tag").map((row) => [row.key, row.conversations])).toEqual([["work", 2], ["ai", 1], ["No tag", 1]]);
  });
});

describe("periods and budget", () => {
  it("resolves weeks from Monday and months across a year change", () => {
    expect(resolvePeriod("this-week", NOW)).toMatchObject({ start: "2026-12-21", end: "2026-12-27" });
    expect(resolvePeriod("last-week", NOW)).toMatchObject({ start: "2026-12-14", end: "2026-12-20" });
    expect(resolvePeriod("last-month", Date.UTC(2027, 0, 15))).toEqual({ label: "2026-12", start: "2026-12-01", end: "2026-12-31" });
    expect(inPeriod(entries, resolvePeriod("this-week", NOW)).map((item) => item.path)).toEqual(["b.md"]);
  });

  it("warns only when this month is over the budget", () => {
    expect(checkBudget(entries, 0, NOW)).toBeNull();
    expect(checkBudget(entries, 3, NOW)).toEqual({ spentUsd: 3.5, budgetUsd: 3, exceeded: true });
    expect(checkBudget(entries, 10, NOW)?.exceeded).toBe(false);
  });
});

describe("reports", () => {
  it("writes a Markdown report with totals, budget, and links", () => {
    const report = renderMarkdownReport(entries, resolvePeriod("this-month", NOW), NOW, 3);
    expect(report).toContain("# AI usage report: 2026-12");
    expect(report).toContain("- **Estimated cost:** $3.50");
    expect(report).toContain("$3.00 (exceeded)");
    expect(report).toContain("[[b|B x]]");
    expect(report).not.toContain("mystery");
  });

  it("writes CSV that opens in Excel and cannot start a formula", () => {
    const csv = renderCsvReport(entries, resolvePeriod("all", NOW));
    expect(csv.startsWith("\uFEFFdate,title,provider")).toBe(true);
    expect(csv).toContain("2026-11-30,'=1+1,claude,mystery,1000,100,,,c.md\r\n");
    expect(renderCsvReport([entry({ title: 'Say "hi", ok' })], resolvePeriod("all", NOW))).toContain('"Say ""hi"", ok"');
  });
});

describe("recalculation", () => {
  it("applies new prices to single-model notes and skips mixed ones", async () => {
    const { app, vault } = fakeVault();
    const service = new ImportService(vault, () => DEFAULT_SETTINGS, () => true, () => NOW);
    const text = "abcd".repeat(1000);
    await service.importBatch([
      conversation([message("1", "user", text), message("2", "assistant", text)]),
      conversation(
        [message("1", "user", text), message("2", "assistant", text), message("3", "assistant", text, { model: "gpt-5.5" })],
        { id: "chatgpt-2", title: "Mixed" },
      ),
    ]);
    const prices = [{ model: "gpt-6.2-sol", input: 100, output: 200 }];
    expect(await recalculateCosts(vault, names, prices)).toEqual({ updated: 1, skipped: 1 });
    const note = vault.listNotes().find((item) => item.path.includes("Test chat"));
    expect(note?.frontmatter.est_cost_usd).toBeCloseTo(0.3, 6);
    expect(app.text(note?.path ?? "")).toContain("**API-equivalent cost:** about $0.30");
    expect(await recalculateCosts(vault, names, prices)).toEqual({ updated: 0, skipped: 1 });
  });
});
