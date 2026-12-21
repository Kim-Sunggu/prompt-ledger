import { Modal, Notice, Setting, type App } from "obsidian";
import { freePath } from "../importer";
import type PromptLedgerPlugin from "../main";
import { renderCsvReport, renderMarkdownReport, resolvePeriod, type PeriodKind } from "../report";
import { joinPath, sanitizeFolder } from "../utils";
import { run } from "./common";

/** Pro: writes a usage report to the vault. */
export class ReportModal extends Modal {
  private period: PeriodKind = "this-month";
  private markdown = true;
  private csv = false;

  constructor(
    app: App,
    private readonly plugin: PromptLedgerPlugin,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Create usage report");
    const { contentEl } = this;
    new Setting(contentEl).setName("Period").addDropdown((dropdown) =>
      dropdown
        .addOptions({
          "this-week": "This week",
          "last-week": "Last week",
          "this-month": "This month",
          "last-month": "Last month",
          all: "All time",
        })
        .setValue(this.period)
        .onChange((value) => {
          this.period = value as PeriodKind;
        }),
    );
    new Setting(contentEl).setName("Markdown note").addToggle((toggle) =>
      toggle.setValue(this.markdown).onChange((value) => {
        this.markdown = value;
      }),
    );
    new Setting(contentEl).setName("CSV file").addToggle((toggle) =>
      toggle.setValue(this.csv).onChange((value) => {
        this.csv = value;
      }),
    );
    new Setting(contentEl).addButton((button) =>
      button.setButtonText("Create").setCta().onClick(() => run(() => this.create())),
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async create(): Promise<void> {
    if (!this.markdown && !this.csv) {
      new Notice("Choose at least one format.");
      return;
    }
    const { settings, vaultPort } = this.plugin;
    const now = Date.now();
    const period = resolvePeriod(this.period, now);
    const entries = this.plugin.ledger();
    const base = joinPath(sanitizeFolder(settings.reportsFolder), `AI usage ${period.label}`);
    if (this.csv) {
      await vaultPort.create(await freePath(vaultPort, base, "csv"), renderCsvReport(entries, period));
    }
    if (this.markdown) {
      const path = await freePath(vaultPort, base, "md");
      await vaultPort.create(path, renderMarkdownReport(entries, period, now, settings.monthlyBudgetUsd));
      await this.app.workspace.openLinkText(path, "", true);
    }
    new Notice("Usage report created.");
    this.close();
  }
}
