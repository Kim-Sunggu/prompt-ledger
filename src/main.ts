import { htmlToMarkdown, Notice, Plugin } from "obsidian";
import { ImportService, type VaultPort } from "./importer";
import { HOUR, LicenseManager } from "./license";
import { parseLog } from "./parser";
import { defaultDeviceLabel, localCacheStore, ObsidianKeyStore, polarTransport } from "./platform/obsidianLicense";
import { ObsidianVault } from "./platform/obsidianVault";
import { propertyNames } from "./render";
import { checkBudget, readLedger, recalculateCosts, type BudgetStatus, type LedgerEntry } from "./report";
import { activePrices, loadSettings, type PluginSettings } from "./settings";
import type { ParseResult } from "./types";
import { BatchModal } from "./ui/batchModal";
import { run, UpgradeModal } from "./ui/common";
import { DASHBOARD_VIEW, DashboardView } from "./ui/dashboardView";
import { ImportModal } from "./ui/importModal";
import { ReportModal } from "./ui/reportModal";
import { LedgerSettingTab } from "./ui/settingsTab";

export default class PromptLedgerPlugin extends Plugin {
  declare settings: PluginSettings;
  license!: LicenseManager;
  importer!: ImportService;
  vaultPort!: VaultPort;

  async onload(): Promise<void> {
    this.settings = loadSettings(await this.loadData());
    this.vaultPort = new ObsidianVault(this.app);
    this.license = new LicenseManager({
      transport: polarTransport,
      keyStore: new ObsidianKeyStore(this.app, {
        get: () => this.settings.licenseKeyFallback,
        set: async (value) => {
          this.settings.licenseKeyFallback = value;
          await this.saveSettings();
        },
      }),
      cacheStore: localCacheStore(this.app),
    });
    await this.license.init();
    this.importer = new ImportService(
      this.vaultPort,
      () => this.settings,
      () => this.license.isProActive(),
    );

    this.registerView(DASHBOARD_VIEW, (leaf) => new DashboardView(leaf, this));
    this.addSettingTab(new LedgerSettingTab(this.app, this));
    this.addRibbonIcon("receipt", "Import AI conversation", () => new ImportModal(this.app, this).open());
    this.addCommands();

    // Makes a request only when a license is active and its last check is more than a day old.
    this.app.workspace.onLayoutReady(() => run(() => this.refreshLicense()));
    this.registerInterval(window.setInterval(() => run(() => this.refreshLicense()), HOUR));
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  parse(fileName: string, text: string): ParseResult {
    return parseLog(text, { fileName, htmlToMarkdown });
  }

  deviceLabel(): string {
    return this.settings.deviceLabel || defaultDeviceLabel();
  }

  ledger(): LedgerEntry[] {
    return readLedger(this.vaultPort.listNotes(), this.names());
  }

  budgetStatus(): BudgetStatus | null {
    return checkBudget(this.ledger(), this.settings.monthlyBudgetUsd, Date.now());
  }

  async openDashboard(): Promise<void> {
    if (!this.requirePro("The cost dashboard")) return;
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(DASHBOARD_VIEW)[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({ type: DASHBOARD_VIEW, active: true });
    await workspace.revealLeaf(leaf);
  }

  openReport(): void {
    if (this.requirePro("Creating reports")) new ReportModal(this.app, this).open();
  }

  private names(): ReturnType<typeof propertyNames> {
    return propertyNames(this.settings, this.license.isProActive());
  }

  private addCommands(): void {
    this.addCommand({
      id: "import-conversation",
      name: "Import a conversation",
      callback: () => new ImportModal(this.app, this).open(),
    });
    this.addCommand({
      id: "batch-import",
      name: "Batch import (Pro)",
      callback: () => {
        if (this.requirePro("Batch import")) new BatchModal(this.app, this).open();
      },
    });
    this.addCommand({
      id: "open-dashboard",
      name: "Open cost dashboard (Pro)",
      callback: () => run(() => this.openDashboard()),
    });
    this.addCommand({
      id: "create-report",
      name: "Create usage report (Pro)",
      callback: () => this.openReport(),
    });
    this.addCommand({
      id: "recalculate-costs",
      name: "Recalculate costs (Pro)",
      callback: () => {
        if (!this.requirePro("Recalculating costs")) return;
        run(async () => {
          const { updated, skipped } = await recalculateCosts(
            this.vaultPort,
            this.names(),
            activePrices(this.settings, true),
          );
          const note = skipped > 0 ? ` ${skipped} notes with several models were skipped. Import them again to update them.` : "";
          new Notice(`Updated the costs of ${updated} notes.${note}`, 8000);
        });
      },
    });
  }

  private requirePro(feature: string): boolean {
    if (this.license.isProActive()) return true;
    new UpgradeModal(this.app, this, feature).open();
    return false;
  }

  private async refreshLicense(): Promise<void> {
    const before = this.license.isProActive();
    const state = await this.license.refresh();
    if (before && state.kind === "locked") new Notice(`Pro is locked. ${state.reason}`, 10_000);
  }
}
