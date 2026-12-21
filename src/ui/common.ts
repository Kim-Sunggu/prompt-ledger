import { Modal, Notice, Setting, type App } from "obsidian";
import type { LicenseState } from "../license";
import type PromptLedgerPlugin from "../main";
import type { PickedFile } from "../archive";
import { isoDateTime } from "../utils";

export interface PickOptions {
  accept: string;
  multiple?: boolean;
  folder?: boolean;
}

/** Opens the system file dialog. Works on desktop and mobile without Node APIs. */
export function pickFiles(parent: HTMLElement, options: PickOptions, onPick: (files: PickedFile[]) => void): void {
  const input = parent.createEl("input", { type: "file", cls: "prompt-ledger-hidden" });
  if (options.folder) input.setAttribute("webkitdirectory", "");
  else input.accept = options.accept;
  input.multiple = options.multiple ?? false;
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (files.length > 0) onPick(files);
  });
  input.click();
}

export function describeLicense(state: LicenseState): string {
  switch (state.kind) {
    case "none":
      return "Pro is not active. All free features work without a key.";
    case "active":
      return `Pro is active. Last checked ${isoDateTime(state.validatedAt)}.`;
    case "grace":
      return `Pro is active. The last check was ${isoDateTime(state.validatedAt)}. Go online before ${isoDateTime(state.endsAt)} to keep it active.`;
    case "offline-expired":
      return `Pro is paused, because the key could not be checked since ${isoDateTime(state.validatedAt)}. Go online and select "Check now".`;
    case "locked":
      return `Pro is locked. ${state.reason}`;
  }
}

/** Shown only when the user starts a Pro command without an active license. */
export class UpgradeModal extends Modal {
  constructor(
    app: App,
    private readonly plugin: PromptLedgerPlugin,
    private readonly feature: string,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("PromptLedger Pro");
    const { contentEl } = this;
    contentEl.createEl("p", { text: `${this.feature} is part of PromptLedger Pro, an optional one-time purchase.` });
    const state = this.plugin.license.getState();
    if (state.kind !== "none") contentEl.createEl("p", { text: describeLicense(state) });
    const list = contentEl.createEl("ul");
    for (const text of [
      "Import whole exports at once, from ZIP archives or folders",
      "Update existing notes with new messages and keep your edits",
      "Cost dashboard, monthly budget, and Markdown or CSV reports",
      "Folder routing, custom names, tags, properties, and prices",
      "Attachment and image extraction",
    ]) {
      list.createEl("li", { text });
    }
    contentEl.createEl("p", { text: "Importing single conversations stays free." });
    const buttons = new Setting(contentEl);
    const url = this.plugin.license.checkoutUrl;
    if (url) {
      buttons.addButton((button) =>
        button.setButtonText("View Pro").setCta().onClick(() => window.open(url)),
      );
    }
    buttons.addButton((button) => button.setButtonText("Close").onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Runs an action and shows errors instead of losing them. */
export function run(action: () => Promise<void>): void {
  action().catch((error: unknown) => {
    console.error("PromptLedger:", error);
    new Notice(error instanceof Error ? error.message : String(error), 8000);
  });
}
