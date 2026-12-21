/**
 * A small stand-in for the parts of the Obsidian API that the plugin uses. The npm package
 * "obsidian" contains types only, so there is nothing to run in a unit test.
 */
import { parse, stringify } from "yaml";

type Listener = (...args: unknown[]) => void;

export class TFile {
  constructor(public path: string) {}
  get name(): string {
    return this.path.split("/").pop() ?? this.path;
  }
  get extension(): string {
    return this.name.split(".").pop() ?? "";
  }
}

export const normalizePath = (path: string): string =>
  path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");

export const htmlToMarkdown = (html: string): string => html.replace(/<[^>]+>/g, "");
export const debounce = (fn: Listener): Listener => fn;

export const Platform = { isDesktopApp: true, isIosApp: false, isAndroidApp: false, isMacOS: false, isWin: false };

export const notices: string[] = [];
export class Notice {
  constructor(message: string) {
    notices.push(message);
  }
}

/** Set by tests. Fails loudly when a test did not expect any network access. */
export const network: {
  calls: { url: string; body: Record<string, unknown> }[];
  respond: (url: string, body: Record<string, unknown>) => { status: number; text: string };
} = {
  calls: [],
  respond: () => {
    throw new Error("Unexpected network request");
  },
};

export async function requestUrl(request: { url: string; body: string }): Promise<{ status: number; text: string }> {
  const body = JSON.parse(request.body) as Record<string, unknown>;
  network.calls.push({ url: request.url, body });
  return network.respond(request.url, body);
}

export class FakeApp {
  files = new Map<string, string | ArrayBuffer>();
  folders = new Set<string>();
  secrets = new Map<string, string>();
  local = new Map<string, unknown>();
  layoutReady: (() => void)[] = [];

  secretStorage = {
    getSecret: (id: string): string | null => this.secrets.get(id) ?? null,
    setSecret: (id: string, value: string): void => void this.secrets.set(id, value),
  };
  loadLocalStorage = (key: string): unknown => this.local.get(key) ?? null;
  saveLocalStorage = (key: string, value: unknown): void => void this.local.set(key, structuredClone(value));

  vault = {
    getMarkdownFiles: (): TFile[] =>
      [...this.files.keys()].filter((path) => path.endsWith(".md")).map((path) => new TFile(path)),
    getFiles: (): TFile[] => [...this.files.keys()].map((path) => new TFile(path)),
    getAbstractFileByPath: (path: string): TFile | null => (this.files.has(path) ? new TFile(path) : null),
    adapter: { exists: async (path: string): Promise<boolean> => this.files.has(path) || this.folders.has(path) },
    read: async (file: TFile): Promise<string> => this.text(file.path),
    create: async (path: string, content: string): Promise<void> => this.add(path, content),
    createBinary: async (path: string, content: ArrayBuffer): Promise<void> => this.add(path, content),
    createFolder: async (path: string): Promise<void> => void this.folders.add(path),
    process: async (file: TFile, change: (content: string) => string): Promise<void> =>
      void this.files.set(file.path, change(this.text(file.path))),
  };

  fileManager = {
    processFrontMatter: async (file: TFile, change: (data: Record<string, unknown>) => void): Promise<void> => {
      const { data, body } = this.split(file.path);
      change(data);
      this.files.set(file.path, `---\n${stringify(data)}---${body}`);
    },
  };

  metadataCache = {
    on: (): object => ({}),
    getFileCache: (file: TFile): { frontmatter?: Record<string, unknown> } => {
      const { data } = this.split(file.path);
      return Object.keys(data).length > 0 ? { frontmatter: data } : {};
    },
  };

  workspace = {
    onLayoutReady: (callback: () => void): void => void this.layoutReady.push(callback),
    getLeavesOfType: (): unknown[] => [],
    openLinkText: async (): Promise<void> => undefined,
  };

  text(path: string): string {
    const content = this.files.get(path);
    if (typeof content !== "string") throw new Error(`Not a text file: ${path}`);
    return content;
  }

  private add(path: string, content: string | ArrayBuffer): void {
    if (this.files.has(path)) throw new Error("File already exists.");
    const parent = path.split("/").slice(0, -1).join("/");
    if (parent !== "" && !this.folders.has(parent)) throw new Error(`Folder does not exist: ${parent}`);
    this.files.set(path, content);
  }

  private split(path: string): { data: Record<string, unknown>; body: string } {
    const text = this.text(path);
    const match = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!match) return { data: {}, body: text };
    return { data: (parse(match[1] ?? "") ?? {}) as Record<string, unknown>, body: text.slice(match[0].length) };
  }
}

export class Plugin {
  commands: { id: string; name: string; callback: () => void }[] = [];
  data: unknown = null;
  constructor(
    public app: FakeApp,
    public manifest: unknown,
  ) {}
  addCommand(command: { id: string; name: string; callback: () => void }): void {
    this.commands.push(command);
  }
  addRibbonIcon(): void {}
  addSettingTab(): void {}
  registerView(): void {}
  registerInterval(id: number): void {
    clearInterval(id);
  }
  async loadData(): Promise<unknown> {
    return structuredClone(this.data);
  }
  async saveData(data: unknown): Promise<void> {
    this.data = structuredClone(data);
  }
}

export const opened: string[] = [];
export class Modal {
  constructor(public app: FakeApp) {}
  open(): void {
    opened.push(this.constructor.name);
  }
  close(): void {}
}
export class FuzzySuggestModal extends Modal {}
export class ItemView {}
export class PluginSettingTab {}
export class Setting {}
