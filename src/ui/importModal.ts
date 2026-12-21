import { FuzzySuggestModal, Modal, Setting, TFile, type App } from "obsidian";
import type PromptLedgerPlugin from "../main";
import type { Conversation, ParseResult } from "../types";
import { errorMessage, formatInt, formatUsd, isoDate } from "../utils";
import { pickFiles, run } from "./common";

/** Free: imports one conversation from one file. */
export class ImportModal extends Modal {
  constructor(
    app: App,
    private readonly plugin: PromptLedgerPlugin,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Import a conversation");
    this.contentEl.addClass("prompt-ledger-modal");
    this.showStart();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private showStart(error?: string): void {
    const { contentEl } = this;
    contentEl.empty();
    if (error) contentEl.createEl("p", { text: error, cls: "prompt-ledger-error" });
    new Setting(contentEl)
      .setName("From your device")
      .setDesc("Conversation exports from ChatGPT, Claude, or Gemini as JSON, or a Markdown log.")
      .addButton((button) =>
        button.setButtonText("Choose file").setCta().onClick(() => {
          pickFiles(
            contentEl,
            { accept: ".json,.md,.markdown,.txt,.zip,application/json,text/markdown,text/plain" },
            ([file]) => {
              if (!file) return;
              if (/\.zip$/i.test(file.name)) {
                this.showStart(
                  "ZIP archives need batch import, which is a Pro feature. To import for free, unpack the archive and choose conversations.json.",
                );
                return;
              }
              run(async () => this.load(file.name, await file.text()));
            },
          );
        }),
      );
    new Setting(contentEl)
      .setName("From this vault")
      .setDesc("A JSON or Markdown log that is already in your vault.")
      .addButton((button) =>
        button.setButtonText("Choose note").onClick(() => {
          new VaultFilePicker(this.app, (file) => {
            run(async () => this.load(file.name, await this.app.vault.read(file)));
          }).open();
        }),
      );
    contentEl.createEl("p", {
      text: "Everything is processed on this device. Nothing is uploaded.",
      cls: "setting-item-description",
    });
  }

  /** Parses the text, then imports directly or asks which conversation to import. */
  async load(fileName: string, text: string): Promise<void> {
    let parsed: ParseResult;
    try {
      parsed = this.plugin.parse(fileName, text);
    } catch (error) {
      this.showStart(errorMessage(error));
      return;
    }
    const [only] = parsed.conversations;
    if (parsed.conversations.length === 1 && only) {
      await this.import(only, 1);
      return;
    }
    new ConversationPicker(this.app, parsed.conversations, (conversation) => {
      run(() => this.import(conversation, parsed.conversations.length));
    }).open();
  }

  private async import(conversation: Conversation, available: number): Promise<void> {
    const { status, path, cost } = await this.plugin.importer.importOne(conversation);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", {
      text:
        status === "created"
          ? `Imported "${conversation.title}".`
          : `"${conversation.title}" is already in your vault, so nothing was changed.`,
    });
    const list = contentEl.createEl("ul");
    list.createEl("li", { text: `Model: ${cost.primaryModel}${cost.modelAssumed ? " (assumed)" : ""}` });
    list.createEl("li", {
      text: `Tokens: about ${formatInt(cost.tokensIn)} in, ${formatInt(cost.tokensOut)} out`,
    });
    list.createEl("li", {
      text: `API-equivalent cost: ${cost.costUsd === null ? "unknown" : `about ${formatUsd(cost.costUsd)}`}`,
    });
    if (available > 1 && !this.plugin.license.isProActive()) {
      contentEl.createEl("p", {
        text: `This file has ${formatInt(available)} conversations. You can import them one by one, or all at once with Pro.`,
        cls: "setting-item-description",
      });
    }
    new Setting(contentEl)
      .addButton((button) => button.setButtonText("Import another").onClick(() => this.showStart()))
      .addButton((button) =>
        button.setButtonText("Open note").setCta().onClick(() => {
          this.close();
          run(() => this.app.workspace.openLinkText(path, "", true));
        }),
      );
  }
}

class ConversationPicker extends FuzzySuggestModal<Conversation> {
  constructor(
    app: App,
    private readonly conversations: Conversation[],
    private readonly onPick: (conversation: Conversation) => void,
  ) {
    super(app);
    this.setPlaceholder("Choose a conversation to import");
  }

  getItems(): Conversation[] {
    return this.conversations;
  }

  getItemText(item: Conversation): string {
    const date = item.createdAt === null ? "" : `${isoDate(item.createdAt)}  `;
    return `${date}${item.title}  (${item.messages.length} messages)`;
  }

  onChooseItem(item: Conversation): void {
    this.onPick(item);
  }
}

class VaultFilePicker extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private readonly onPick: (file: TFile) => void,
  ) {
    super(app);
    this.setPlaceholder("Choose a conversation log");
  }

  getItems(): TFile[] {
    return this.app.vault.getFiles().filter((file) => ["json", "md", "txt"].includes(file.extension));
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.onPick(file);
  }
}
