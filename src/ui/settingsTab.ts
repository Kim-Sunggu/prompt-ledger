import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import type { CostMode } from "../cost";
import type PromptLedgerPlugin from "../main";
import { DEFAULT_PRICES } from "../pricing";
import { DEFAULT_SETTINGS, formatPriceTable, parsePriceTable, type PluginSettings } from "../settings";
import { describeLicense, run } from "./common";

type TextSetting = {
  [K in keyof PluginSettings]: string extends PluginSettings[K] ? K : never;
}[keyof PluginSettings];

export class LedgerSettingTab extends PluginSettingTab {
  private keyInput = "";

  constructor(
    app: App,
    private readonly plugin: PromptLedgerPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("prompt-ledger-settings");
    this.showImport(containerEl);
    this.showLicense(containerEl);
    if (this.plugin.license.isProActive()) this.showPro(containerEl);
  }

  private showImport(parent: HTMLElement): void {
    this.addText(parent, "importFolder", "Import folder", "Notes are created in this folder.");
    new Setting(parent)
      .setName("Cost estimate")
      .setDesc("Chat APIs charge for the whole conversation again with every reply. The first option includes that and is an upper estimate. The second counts every message once and is a lower estimate.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ context: "Include repeated context", simple: "Count each message once" })
          .setValue(this.plugin.settings.costMode)
          .onChange(async (value) => {
            this.plugin.settings.costMode = value as CostMode;
            await this.plugin.saveSettings();
          }),
      );
    const providers = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", local: "local logs" } as const;
    for (const provider of ["chatgpt", "claude", "gemini", "local"] as const) {
      new Setting(parent)
        .setName(`Assumed model for ${providers[provider]}`)
        .setDesc("Used for the estimate when the export does not name a model.")
        .addText((text) =>
          text
            .setPlaceholder("No model")
            .setValue(this.plugin.settings.assumedModels[provider])
            .onChange(async (value) => {
              this.plugin.settings.assumedModels[provider] = value.trim();
              await this.plugin.saveSettings();
            }),
        );
    }
  }

  private showLicense(parent: HTMLElement): void {
    const { license } = this.plugin;
    const state = license.getState();
    new Setting(parent).setName("PromptLedger Pro").setHeading();
    const status = new Setting(parent).setName("Status").setDesc(describeLicense(state));

    if (state.kind !== "none") {
      status.addButton((button) =>
        button.setButtonText("Check now").onClick(() =>
          run(async () => {
            button.setDisabled(true);
            const before = state.kind === "active" || state.kind === "grace" ? state.validatedAt : 0;
            const after = await license.refresh(true);
            const confirmed = after.kind === "active" && after.validatedAt > before;
            new Notice(confirmed ? "License confirmed." : after.kind === "locked" ? after.reason : "Polar could not be reached.");
            this.display();
          }),
        ),
      );
      status.addButton((button) =>
        button.setButtonText("Deactivate").onClick(() =>
          run(async () => {
            button.setDisabled(true);
            const result = await license.deactivate();
            new Notice(result.ok ? "License removed from this device." : result.message);
            this.display();
          }),
        ),
      );
    } else if (license.checkoutUrl) {
      status.addButton((button) =>
        button.setButtonText("View Pro").onClick(() => window.open(license.checkoutUrl)),
      );
    }

    if (license.isProActive()) return;
    if (!license.isConfigured) {
      new Setting(parent).setName("License key").setDesc("Pro purchases are not open yet in this version.");
      return;
    }
    new Setting(parent)
      .setName("Device label")
      .setDesc("Shown in your Polar customer portal, so you can tell your devices apart.")
      .addText((text) =>
        text.setValue(this.plugin.deviceLabel()).onChange(async (value) => {
          this.plugin.settings.deviceLabel = value.trim();
          await this.plugin.saveSettings();
        }),
      );
    new Setting(parent)
      .setName("License key")
      .setDesc("Activating sends the key and the device label to api.polar.sh. While Pro is active, the key and an activation id are checked there about once a day. Pro keeps working for 7 days without a connection.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text.setValue(this.keyInput).onChange((value) => {
          this.keyInput = value;
        });
      })
      .addButton((button) =>
        button.setButtonText("Activate").setCta().onClick(() =>
          run(async () => {
            button.setDisabled(true);
            const result = await license.activate(this.keyInput, this.plugin.deviceLabel());
            new Notice(result.ok ? "Pro is active. Thank you!" : result.message, 8000);
            if (result.ok) this.keyInput = "";
            this.display();
          }),
        ),
      );
  }

  private showPro(parent: HTMLElement): void {
    const { settings } = this.plugin;
    const variables = "Available: {provider}, {model}, {title}, {YYYY}, {MM}, {DD}.";
    new Setting(parent).setName("Templates").setHeading();
    this.addText(parent, "folderTemplate", "Subfolders", `Folders inside the import folder. ${variables}`);
    this.addText(parent, "fileNameTemplate", "Note name", variables);
    this.addText(parent, "tagsTemplate", "Tags", `Separate tags with commas. ${variables}`);
    this.addTextArea(parent, "headerTemplate", "Note header", `Text at the top of new notes. ${variables}`, "Topic: [[AI chats]]");
    this.addTextArea(parent, "renameProperties", "Rename properties", "One pair per line, for example \"provider: source\".", "provider: source");
    this.addTextArea(parent, "extraProperties", "Extra properties", `One pair per line, added to new notes. ${variables}`, "status: archived");

    new Setting(parent).setName("Attachments").setHeading();
    new Setting(parent)
      .setName("Extract attachments")
      .setDesc("Saves images from ChatGPT exports, and adds the text of files that Claude extracted.")
      .addToggle((toggle) =>
        toggle.setValue(settings.extractAttachments).onChange(async (value) => {
          settings.extractAttachments = value;
          await this.plugin.saveSettings();
        }),
      );
    this.addText(parent, "attachmentsFolder", "Attachment folder", "Images are saved here.");

    new Setting(parent).setName("Costs and reports").setHeading();
    this.addText(parent, "reportsFolder", "Report folder", "Markdown and CSV reports are saved here.");
    new Setting(parent)
      .setName("Monthly budget in USD")
      .setDesc("You see a warning after an import and in the dashboard when the estimate is higher. Use 0 for no budget.")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.setValue(String(settings.monthlyBudgetUsd)).onChange(async (value) => {
          const budget = Number(value);
          settings.monthlyBudgetUsd = Number.isFinite(budget) && budget >= 0 ? budget : 0;
          await this.plugin.saveSettings();
        });
      });
    this.showPrices(parent);
  }

  private showPrices(parent: HTMLElement): void {
    const { settings } = this.plugin;
    let draft = formatPriceTable(settings.customPrices ?? DEFAULT_PRICES);
    const errors = createFragment();
    const errorEl = errors.createSpan({ cls: "prompt-ledger-error" });
    new Setting(parent)
      .setClass("prompt-ledger-wide")
      .setName("Prices")
      .setDesc("One model per line: name, input price, output price, and an optional start date. Prices are in USD per one million tokens.")
      .addTextArea((area) => {
        area.inputEl.rows = 12;
        area.inputEl.spellcheck = false;
        area.setValue(draft).onChange((value) => {
          draft = value;
        });
      });
    new Setting(parent)
      .setDesc(errors)
      .addButton((button) =>
        button.setButtonText("Use built-in prices").onClick(() =>
          run(async () => {
            settings.customPrices = null;
            await this.plugin.saveSettings();
            this.display();
          }),
        ),
      )
      .addButton((button) =>
        button.setButtonText("Save prices").setCta().onClick(() =>
          run(async () => {
            const parsed = parsePriceTable(draft);
            errorEl.setText(parsed.errors.slice(0, 3).join(" "));
            if (parsed.errors.length > 0) return;
            settings.customPrices = parsed.prices;
            await this.plugin.saveSettings();
            new Notice('Prices saved. Run "Recalculate costs" to apply them to existing notes.');
          }),
        ),
      );
  }

  private addText(parent: HTMLElement, key: TextSetting, name: string, desc: string): void {
    new Setting(parent)
      .setName(name)
      .setDesc(desc)
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS[key])
          .setValue(this.plugin.settings[key])
          .onChange(async (value) => {
            this.plugin.settings[key] = value;
            await this.plugin.saveSettings();
          }),
      );
  }

  private addTextArea(parent: HTMLElement, key: TextSetting, name: string, desc: string, placeholder: string): void {
    new Setting(parent)
      .setName(name)
      .setDesc(desc)
      .addTextArea((area) =>
        area
          .setPlaceholder(placeholder)
          .setValue(this.plugin.settings[key])
          .onChange(async (value) => {
            this.plugin.settings[key] = value;
            await this.plugin.saveSettings();
          }),
      );
  }
}
