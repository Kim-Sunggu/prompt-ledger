import { assetExtension, assetFileName, type AssetFinder } from "./archive";
import { summarizeCost, type CostSummary } from "./cost";
import {
  appendMessages, applyUsage, ID_PROPERTY, LAST_PROPERTY, messageIdsIn, propertyNames, renderMessages, renderNote,
  replaceSummary, templateVars, usageProperties, type RenderContext,
} from "./render";
import { activePrices, DEFAULT_SETTINGS, type PluginSettings } from "./settings";
import type { ChatMessage, Conversation } from "./types";
import { asString, errorMessage, fillTemplate, joinPath, sanitizeFolder, sanitizeSegment } from "./utils";

export interface NoteInfo {
  path: string;
  frontmatter: Record<string, unknown>;
}

/** Everything the importer needs from the vault. Implemented by Obsidian and by an in-memory fake. */
export interface VaultPort {
  /** Notes that have frontmatter. */
  listNotes(): NoteInfo[];
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  /** Creates missing parent folders. */
  create(path: string, content: string): Promise<void>;
  createBinary(path: string, data: Uint8Array): Promise<void>;
  process(path: string, change: (content: string) => string): Promise<void>;
  processFrontmatter(path: string, change: (frontmatter: Record<string, unknown>) => void): Promise<void>;
}

/** Returns "base.ext", or "base 2.ext" and so on when the name is taken. */
export async function freePath(vault: VaultPort, base: string, extension: string): Promise<string> {
  let path = `${base}.${extension}`;
  for (let n = 2; await vault.exists(path); n++) path = `${base} ${n}.${extension}`;
  return path;
}

export class ProRequiredError extends Error {
  constructor(feature: string) {
    super(`${feature} is a PromptLedger Pro feature.`);
    this.name = "ProRequiredError";
  }
}

interface KnownNote {
  path: string;
  lastMessage: string | undefined;
}

export interface SingleResult {
  status: "created" | "exists";
  path: string;
  cost: CostSummary;
}

export interface BatchOptions {
  findAsset?: AssetFinder;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
}

export interface BatchResult {
  created: number;
  updated: number;
  unchanged: number;
  newMessages: number;
  attachments: number;
  cancelled: boolean;
  failures: string[];
}

export class ImportService {
  constructor(
    private readonly vault: VaultPort,
    private readonly getSettings: () => PluginSettings,
    private readonly isPro: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  estimate(conversation: Conversation): CostSummary {
    const settings = this.getSettings();
    return summarizeCost(conversation, {
      mode: settings.costMode,
      prices: activePrices(settings, this.isPro()),
      assumedModels: settings.assumedModels,
    });
  }

  /** Free. Creates one note. An existing note for the same conversation is reported, not changed. */
  async importOne(conversation: Conversation): Promise<SingleResult> {
    const cost = this.estimate(conversation);
    const known = this.indexNotes().get(conversation.id);
    if (known) return { status: "exists", path: known.path, cost };
    return { status: "created", path: await this.createNote(conversation, cost, new Map()), cost };
  }

  /** Pro. Creates missing notes and adds only new messages to notes that already exist. */
  async importBatch(conversations: Conversation[], options: BatchOptions = {}): Promise<BatchResult> {
    if (!this.isPro()) throw new ProRequiredError("Batch import");
    const result: BatchResult = {
      created: 0, updated: 0, unchanged: 0, newMessages: 0, attachments: 0, cancelled: false, failures: [],
    };
    const index = this.indexNotes();
    for (const [position, conversation] of conversations.entries()) {
      if (options.isCancelled?.()) {
        result.cancelled = true;
        break;
      }
      try {
        const cost = this.estimate(conversation);
        const known = index.get(conversation.id);
        const lastMessage = conversation.messages[conversation.messages.length - 1]?.id;
        if (!known) {
          const assets = await this.saveAssets(conversation, conversation.messages, options, result);
          // Remembered here because Obsidian indexes new notes with a delay.
          const path = await this.createNote(conversation, cost, assets);
          index.set(conversation.id, { path, lastMessage });
          result.created++;
        } else {
          const added = await this.updateNote(known, conversation, cost, options, result);
          result.newMessages += added;
          if (added > 0) {
            known.lastMessage = lastMessage;
            result.updated++;
          } else {
            result.unchanged++;
          }
        }
      } catch (error) {
        result.failures.push(`${conversation.title}: ${errorMessage(error)}`);
      }
      options.onProgress?.(position + 1, conversations.length);
    }
    return result;
  }

  private indexNotes(): Map<string, KnownNote> {
    const index = new Map<string, KnownNote>();
    for (const note of this.vault.listNotes()) {
      const id = asString(note.frontmatter[ID_PROPERTY]);
      if (id && !index.has(id)) {
        index.set(id, { path: note.path, lastMessage: asString(note.frontmatter[LAST_PROPERTY]) });
      }
    }
    return index;
  }

  private context(cost: CostSummary, assets: ReadonlyMap<string, string>): RenderContext {
    return { settings: this.getSettings(), pro: this.isPro(), cost, now: this.now(), assets };
  }

  private async createNote(
    conversation: Conversation,
    cost: CostSummary,
    assets: ReadonlyMap<string, string>,
  ): Promise<string> {
    const settings = this.getSettings();
    const pro = this.isPro();
    const raw = templateVars(conversation, cost, this.now());
    // Clean each value first, so a title such as "a/b" cannot create extra folders.
    const vars = Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, sanitizeSegment(value)]));
    const folder = joinPath(
      sanitizeFolder(settings.importFolder),
      pro ? sanitizeFolder(fillTemplate(settings.folderTemplate, vars)) : "",
    );
    const template = (pro && settings.fileNameTemplate.trim()) || DEFAULT_SETTINGS.fileNameTemplate;
    const name = sanitizeSegment(fillTemplate(template, vars), 120) || "Untitled chat";
    const path = await freePath(this.vault, joinPath(folder, name), "md");
    await this.vault.create(path, renderNote(conversation, this.context(cost, assets)));
    return path;
  }

  private async updateNote(
    { path, lastMessage }: KnownNote,
    conversation: Conversation,
    cost: CostSummary,
    options: BatchOptions,
    result: BatchResult,
  ): Promise<number> {
    const note = await this.vault.read(path);
    const fresh = newMessages(conversation.messages, messageIdsIn(note), lastMessage);
    if (fresh.length === 0) return 0;
    const assets = await this.saveAssets(conversation, fresh, options, result);
    const context = this.context(cost, assets);
    await this.vault.process(path, (content) => {
      // Check again inside the atomic step, in case the note changed in the meantime.
      const present = messageIdsIn(content);
      const missing = fresh.filter((message) => !present.has(message.id));
      if (missing.length === 0) return content;
      return replaceSummary(appendMessages(content, renderMessages(missing, context)), cost);
    });
    const names = propertyNames(context.settings, context.pro);
    const usage = usageProperties(conversation, cost, names);
    await this.vault.processFrontmatter(path, (frontmatter) => applyUsage(frontmatter, usage, names));
    return fresh.length;
  }

  private async saveAssets(
    conversation: Conversation,
    messages: ChatMessage[],
    options: BatchOptions,
    result: BatchResult,
  ): Promise<Map<string, string>> {
    const saved = new Map<string, string>();
    const settings = this.getSettings();
    if (!options.findAsset || !settings.extractAttachments) return saved;
    for (const attachment of messages.flatMap((message) => message.attachments)) {
      const id = attachment.assetId;
      if (!id || saved.has(id)) continue;
      try {
        const asset = await options.findAsset(id);
        const extension = asset ? assetExtension(asset) : null;
        if (!asset || !extension) continue;
        const folder = joinPath(sanitizeFolder(settings.attachmentsFolder), conversation.provider);
        const path = joinPath(folder, assetFileName(id, extension));
        if (!(await this.vault.exists(path))) {
          await this.vault.createBinary(path, asset.data);
          result.attachments++;
        }
        saved.set(id, path);
      } catch (error) {
        result.failures.push(`${conversation.title}, attachment ${attachment.name}: ${errorMessage(error)}`);
      }
    }
    return saved;
  }
}

/**
 * Picks the messages to add. Messages up to the last imported one are never added again, so a
 * message the user deleted from the note stays deleted. If the last imported message is not part of
 * the conversation any more (the user switched to another branch), the ids in the note decide.
 */
export function newMessages(
  messages: ChatMessage[],
  present: ReadonlySet<string>,
  lastImported: string | undefined,
): ChatMessage[] {
  const position = lastImported ? messages.findIndex((message) => message.id === lastImported) : -1;
  return messages.slice(position + 1).filter((message) => !present.has(message.id));
}
