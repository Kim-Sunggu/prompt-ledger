import { debounce, ItemView, Setting, type WorkspaceLeaf } from "obsidian";
import type PromptLedgerPlugin from "../main";
import { groupEntries, totalOf, type GroupBy, type GroupRow } from "../report";
import { formatInt, formatUsd } from "../utils";

export const DASHBOARD_VIEW = "prompt-ledger-dashboard";

/** Pro: totals, budget, and a grouped table over all imported notes. */
export class DashboardView extends ItemView {
  private groupBy: GroupBy = "month";

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: PromptLedgerPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return DASHBOARD_VIEW;
  }

  getDisplayText(): string {
    return "AI cost dashboard";
  }

  getIcon(): string {
    return "receipt";
  }

  async onOpen(): Promise<void> {
    const refresh = debounce(() => this.render(), 1000, true);
    this.registerEvent(this.app.metadataCache.on("changed", refresh));
    this.registerEvent(this.app.metadataCache.on("deleted", refresh));
    this.render();
  }

  render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("prompt-ledger-dashboard");
    if (!this.plugin.license.isProActive()) {
      contentEl.createEl("p", { text: "The cost dashboard needs an active Pro license. Your notes and their usage estimates stay available." });
      return;
    }
    const entries = this.plugin.ledger();
    if (entries.length === 0) {
      contentEl.createEl("p", { text: "No imported conversations yet." });
      return;
    }

    const total = totalOf("Total", entries);
    const cards = contentEl.createDiv({ cls: "prompt-ledger-cards" });
    addCard(cards, "Estimated cost", formatUsd(total.costUsd));
    addCard(cards, "Conversations", formatInt(total.conversations));
    addCard(cards, "Tokens in", formatInt(total.tokensIn));
    addCard(cards, "Tokens out", formatInt(total.tokensOut));
    const budget = this.plugin.budgetStatus();
    if (budget) {
      const card = addCard(
        cards,
        budget.exceeded ? "This month, over budget" : "This month",
        `${formatUsd(budget.spentUsd)} of ${formatUsd(budget.budgetUsd)}`,
      );
      card.toggleClass("is-over-budget", budget.exceeded);
    }

    new Setting(contentEl)
      .setName("Group by")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ month: "Month", model: "Model", provider: "Provider", tag: "Tag" })
          .setValue(this.groupBy)
          .onChange((value) => {
            this.groupBy = value as GroupBy;
            this.render();
          }),
      )
      .addButton((button) => button.setButtonText("Create report").onClick(() => this.plugin.openReport()));
    renderTable(contentEl, groupEntries(entries, this.groupBy));
    contentEl.createEl("p", {
      text: `Token counts are approximate. Costs are API-equivalent estimates, not what a subscription charges.${total.unpriced > 0 ? ` ${formatInt(total.unpriced)} conversations have no price and are not included.` : ""}`,
      cls: "setting-item-description",
    });
  }
}

function addCard(parent: HTMLElement, label: string, value: string): HTMLElement {
  const card = parent.createDiv({ cls: "prompt-ledger-card" });
  card.createDiv({ text: label, cls: "prompt-ledger-card-label" });
  card.createDiv({ text: value, cls: "prompt-ledger-card-value" });
  return card;
}

function renderTable(parent: HTMLElement, rows: GroupRow[]): void {
  const table = parent.createDiv({ cls: "prompt-ledger-scroll" }).createEl("table");
  const head = table.createEl("thead").createEl("tr");
  for (const title of ["Name", "Cost", "Conversations", "Tokens in", "Tokens out"]) head.createEl("th", { text: title });
  const body = table.createEl("tbody");
  const highest = Math.max(...rows.map((row) => row.costUsd), 0);
  for (const row of rows) {
    const line = body.createEl("tr");
    line.createEl("td", { text: row.key });
    const cost = line.createEl("td", { text: formatUsd(row.costUsd) });
    const bar = cost.createEl("progress", { cls: "prompt-ledger-bar", attr: { "aria-hidden": "true" } });
    bar.max = highest || 1;
    bar.value = row.costUsd;
    for (const value of [row.conversations, row.tokensIn, row.tokensOut]) {
      line.createEl("td", { text: formatInt(value) });
    }
  }
}
