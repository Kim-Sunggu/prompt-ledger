import { unzipSync } from "fflate";
import { sanitizeSegment } from "./utils";

export interface LogFile {
  name: string;
  text(): Promise<string>;
}

export interface Asset {
  fileName: string;
  data: Uint8Array;
}

/** Finds the binary for a provider asset id, or null. */
export type AssetFinder = (assetId: string) => Promise<Asset | null>;

/** The part of the browser's File that is needed. Keeps this module testable without a DOM. */
export interface PickedFile {
  name: string;
  size: number;
  webkitRelativePath?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface OpenedFiles {
  logs: LogFile[];
  findAsset: AssetFinder;
  warnings: string[];
}

/** Protects against damaged or hostile archives that unpack to absurd sizes. */
const MAX_LOG_BYTES = 600 * 1024 * 1024;
const MAX_ASSET_BYTES = 50 * 1024 * 1024;

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const isLogName = (path: string): boolean =>
  /\.(json|md|markdown|txt)$/i.test(path) && !baseName(path).startsWith(".") && !path.startsWith("__MACOSX/");
/** File names that ChatGPT, Claude, and Google Takeout use for the conversations themselves. */
const isMainLog = (path: string): boolean => /^(conversations(-\d+)?|MyActivity)\.json$/i.test(baseName(path));

/** Opens any mix of ZIP archives, loose files, and folder contents. */
export async function openFiles(files: PickedFile[]): Promise<OpenedFiles> {
  const logs: LogFile[] = [];
  const finders: AssetFinder[] = [];
  const warnings: string[] = [];

  for (const file of files.filter((item) => /\.zip$/i.test(item.name))) {
    try {
      const zip = openZip(new Uint8Array(await file.arrayBuffer()));
      logs.push(...zip.logs.map((log) => ({ ...log, name: `${file.name}/${log.name}` })));
      finders.push(zip.findAsset);
      warnings.push(...zip.warnings);
    } catch {
      warnings.push(`${file.name}: not a readable ZIP archive.`);
    }
  }

  const loose = files.filter((item) => !/\.zip$/i.test(item.name));
  const pathOf = (file: PickedFile): string => file.webkitRelativePath || file.name;
  const chosen = new Set(preferMainLogs(loose.map(pathOf)));
  for (const file of loose) {
    if (chosen.has(pathOf(file))) logs.push({ name: pathOf(file), text: () => file.text() });
  }
  finders.push(async (assetId) => {
    const file = loose.find((item) => matchesAsset(item.name, assetId) && item.size <= MAX_ASSET_BYTES);
    return file ? { fileName: file.name, data: new Uint8Array(await file.arrayBuffer()) } : null;
  });

  return {
    logs,
    warnings,
    findAsset: async (assetId) => {
      for (const find of finders) {
        const asset = await find(assetId);
        if (asset) return asset;
      }
      return null;
    },
  };
}

function preferMainLogs(paths: string[]): string[] {
  const main = paths.filter(isMainLog);
  return main.length > 0 ? main : paths.filter(isLogName);
}

export function openZip(bytes: Uint8Array): { logs: LogFile[]; findAsset: AssetFinder; warnings: string[] } {
  const warnings: string[] = [];
  const sizes = new Map<string, number>();
  unzipSync(bytes, {
    filter: (entry) => {
      sizes.set(entry.name, entry.originalSize);
      return false; // Only list the contents. Entries are unpacked one at a time, on demand.
    },
  });
  const names = preferMainLogs([...sizes.keys()]).filter((name) => {
    if ((sizes.get(name) ?? 0) <= MAX_LOG_BYTES) return true;
    warnings.push(`${name}: skipped because it is larger than 600 MB.`);
    return false;
  });
  const read = (name: string): Uint8Array | undefined =>
    unzipSync(bytes, { filter: (entry) => entry.name === name })[name];

  return {
    warnings,
    logs: names.map((name) => ({
      name,
      text: async () => new TextDecoder().decode(read(name) ?? new Uint8Array()),
    })),
    findAsset: async (assetId) => {
      const name = [...sizes.keys()].find((path) => matchesAsset(baseName(path), assetId));
      if (!name || (sizes.get(name) ?? 0) > MAX_ASSET_BYTES) return null;
      const data = read(name);
      return data ? { fileName: baseName(name), data } : null;
    },
  };
}

function matchesAsset(fileName: string, assetId: string): boolean {
  return fileName === assetId || fileName.startsWith(`${assetId}-`) || fileName.startsWith(`${assetId}.`);
}

const SAFE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "pdf", "mp3", "wav", "m4a", "mp4", "webm", "csv", "txt",
]);

/** Decides the extension from the content first, because ChatGPT exports many images as ".dat". */
export function assetExtension(asset: Asset): string | null {
  const head = asset.data;
  const starts = (...bytes: number[]): boolean => bytes.every((byte, index) => head[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "gif";
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf";
  if (starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45) return "webp";
  const extension = /\.([a-z0-9]+)$/i.exec(asset.fileName)?.[1]?.toLowerCase() ?? "";
  return SAFE_EXTENSIONS.has(extension) ? extension : null;
}

export function assetFileName(assetId: string, extension: string): string {
  return `${sanitizeSegment(assetId, 100).replace(/\s/g, "-") || "file"}.${extension}`;
}
