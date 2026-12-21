import { Modal, Platform, Setting, type App } from "obsidian";
import { openFiles, type OpenedFiles, type PickedFile } from "../archive";
import type { BatchResult } from "../importer";
import type PromptLedgerPlugin from "../main";
import type { Conversation } from "../types";
import { errorMessage, formatInt, formatUsd } from "../utils";
import { pickFiles, run } from "./common";

const MAX_LISTED_PROBLEMS = 20;

/** Pro: imports many conversations and updates notes that already exist. */
export class BatchModal extends Modal {
  private cancelled = false;

  constructor(
    app: App,
    private readonly plugin: PromptLedgerPlugin,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Batch import");
    this.contentEl.addClass("prompt-ledger-modal");
    const { contentEl } = this;
    const start = (files: PickedFile[]): void => run(() => this.prepare(files));
    new Setting(contentEl)
      .setName("Files")
      .setDesc("ZIP archives from ChatGPT, Claude, or Google Takeout, or several JSON and Markdown files.")
      .addButton((button) =>
        button.setButtonText("Choose files").setCta().onClick(() =>
          pickFiles(contentEl, { accept: ".zip,.json,.md,.markdown,.txt,application/zip", multiple: true }, start),
        ),
      );
    if (Platform.isDesktopApp) {
      new Setting(contentEl)
        .setName("Folder")
        .setDesc("An unpacked export, or a folder with conversation logs.")
        .addButton((button) =>
          button.setButtonText("Choose folder").onClick(() =>
            pickFiles(contentEl, { accept: "", folder: true }, start),
          ),
        );
    }
    contentEl.createEl("p", {
      text: "Existing notes only receive new messages. Your own edits are kept.",
      cls: "setting-item-description",
    });
  }

  onClose(): void {
    this.cancelled = true;
    this.contentEl.empty();
  }

  private async prepare(files: PickedFile[]): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    const status = contentEl.createEl("p", { text: "Reading files..." });
    await nextFrame();
    const opened = await openFiles(files);
    const conversations: Conversation[] = [];
    const problems = [...opened.warnings];
    for (const log of opened.logs) {
      if (this.cancelled) return;
      status.setText(`Reading ${log.name}...`);
      await nextFrame();
      try {
        const parsed = this.plugin.parse(log.name.replace(/^.*\//, ""), await log.text());
        conversations.push(...parsed.conversations);
        problems.push(...parsed.warnings.map((warning) => `${log.name}: ${warning}`));
      } catch (error) {
        problems.push(`${log.name}: ${errorMessage(error)}`);
      }
    }
    if (this.cancelled) return;
    this.confirm(conversations, problems, opened);
  }

  private confirm(conversations: Conversation[], problems: string[], opened: OpenedFiles): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", { text: `Conversations found: ${formatInt(conversations.length)}` });
    listProblems(contentEl, problems);
    const buttons = new Setting(contentEl).addButton((button) =>
      button.setButtonText("Cancel").onClick(() => this.close()),
    );
    if (conversations.length > 0) {
      buttons.addButton((button) =>
        button.setButtonText("Import").setCta().onClick(() => run(() => this.import(conversations, opened))),
      );
    }
  }

  private async import(conversations: Conversation[], opened: OpenedFiles): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    const status = contentEl.createEl("p", { text: "Importing..." });
    const progress = contentEl.createEl("progress", { cls: "prompt-ledger-progress" });
    progress.max = conversations.length;
    new Setting(contentEl).addButton((button) =>
      button.setButtonText("Stop").onClick(() => {
        this.cancelled = true;
      }),
    );
    const result = await this.plugin.importer.importBatch(conversations, {
      findAsset: opened.findAsset,
      isCancelled: () => this.cancelled,
      onProgress: (done, total) => {
        progress.value = done;
        status.setText(`Importing ${formatInt(done)} of ${formatInt(total)}...`);
      },
    });
    this.showResult(result);
  }

  private showResult(result: BatchResult): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", { text: result.cancelled ? "Import stopped." : "Import finished." });
    const list = contentEl.createEl("ul");
    list.createEl("li", { text: `Notes created: ${formatInt(result.created)}` });
    list.createEl("li", {
      text: `Notes updated: ${formatInt(result.updated)} (new messages: ${formatInt(result.newMessages)})`,
    });
    list.createEl("li", { text: `Already up to date: ${formatInt(result.unchanged)}` });
    if (result.attachments > 0) {
      list.createEl("li", { text: `Attachments saved: ${formatInt(result.attachments)}` });
    }
    listProblems(contentEl, result.failures);
    const budget = this.plugin.budgetStatus();
    if (budget?.exceeded) {
      contentEl.createEl("p", {
        text: `This month's estimate is ${formatUsd(budget.spentUsd)}, above your budget of ${formatUsd(budget.budgetUsd)}.`,
        cls: "prompt-ledger-error",
      });
    }
    new Setting(contentEl)
      .addButton((button) =>
        button.setButtonText("Open dashboard").onClick(() => {
          this.close();
          run(() => this.plugin.openDashboard());
        }),
      )
      .addButton((button) => button.setButtonText("Close").setCta().onClick(() => this.close()));
  }
}

function listProblems(parent: HTMLElement, problems: string[]): void {
  if (problems.length === 0) return;
  const details = parent.createEl("details");
  details.createEl("summary", { text: `Skipped or incomplete items: ${formatInt(problems.length)}` });
  const list = details.createEl("ul");
  for (const problem of problems.slice(0, MAX_LISTED_PROBLEMS)) list.createEl("li", { text: problem });
  if (problems.length > MAX_LISTED_PROBLEMS) {
    list.createEl("li", { text: `and ${formatInt(problems.length - MAX_LISTED_PROBLEMS)} more` });
  }
}

/** Lets the window repaint before the next heavy step. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}
