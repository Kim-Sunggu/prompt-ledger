import { normalizePath, TFile, type App } from "obsidian";
import type { NoteInfo, VaultPort } from "../importer";

/** VaultPort on top of the Obsidian API. Uses no Node or Electron APIs, so it also runs on mobile. */
export class ObsidianVault implements VaultPort {
  constructor(private readonly app: App) {}

  listNotes(): NoteInfo[] {
    const notes: NoteInfo[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (frontmatter) notes.push({ path: file.path, frontmatter });
    }
    return notes;
  }

  exists(path: string): Promise<boolean> {
    // The adapter sees case-insensitive file systems correctly. The vault index does not.
    return this.app.vault.adapter.exists(normalizePath(path));
  }

  read(path: string): Promise<string> {
    return this.app.vault.read(this.file(path));
  }

  async create(path: string, content: string): Promise<void> {
    await this.ensureParent(path);
    await this.app.vault.create(normalizePath(path), content);
  }

  async createBinary(path: string, data: Uint8Array): Promise<void> {
    await this.ensureParent(path);
    await this.app.vault.createBinary(normalizePath(path), data.slice().buffer);
  }

  async process(path: string, change: (content: string) => string): Promise<void> {
    await this.app.vault.process(this.file(path), change);
  }

  async processFrontmatter(
    path: string,
    change: (frontmatter: Record<string, unknown>) => void,
  ): Promise<void> {
    await this.app.fileManager.processFrontMatter(this.file(path), change);
  }

  private file(path: string): TFile {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
    return file;
  }

  private async ensureParent(path: string): Promise<void> {
    const folders = normalizePath(path).split("/").slice(0, -1);
    for (let depth = 1; depth <= folders.length; depth++) {
      const folder = folders.slice(0, depth).join("/");
      if (!(await this.exists(folder))) await this.app.vault.createFolder(folder);
    }
  }
}
