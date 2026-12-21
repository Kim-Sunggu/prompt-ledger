/** Small pure helpers. */

export type Json = Record<string, unknown>;

export function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Accepts epoch seconds, epoch milliseconds, or an ISO string. */
export function toMillis(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/** cyrb53: a fast non-cryptographic hash. Used for ids only, never for secrets. */
export function shortHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Message ids end up inside Obsidian comments, so only a safe alphabet is allowed. */
export function safeId(raw: string): string {
  return /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : `h${shortHash(raw)}`;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** Local-time date parts, so notes land in the month the user remembers. */
export function dateParts(ms: number): { YYYY: string; MM: string; DD: string } {
  const d = new Date(ms);
  return { YYYY: pad(d.getFullYear(), 4), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()) };
}

export function isoDate(ms: number): string {
  const { YYYY, MM, DD } = dateParts(ms);
  return `${YYYY}-${MM}-${DD}`;
}

export function isoDateTime(ms: number): string {
  const d = new Date(ms);
  return `${isoDate(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Makes one path segment safe on Windows, macOS, Linux, iOS, and Android, and inside wikilinks. */
export function sanitizeSegment(raw: string, maxLength = 80): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex -- control characters are not allowed in file names
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cut = Array.from(cleaned)
    .slice(0, maxLength)
    .join("")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cut)) return `${cut}_`;
  return cut;
}

/** Sanitizes a slash-separated folder path. Drops empty, "." and ".." segments. */
export function sanitizeFolder(path: string): string {
  return path
    .split("/")
    .map((segment) => sanitizeSegment(segment))
    .filter((segment) => segment !== "")
    .join("/");
}

export function joinPath(...parts: string[]): string {
  return parts.filter((part) => part !== "").join("/");
}

/** Replaces {name} placeholders. Unknown placeholders are left as they are. */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([A-Za-z_]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? (vars[name] ?? "") : match,
  );
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function formatInt(value: number): string {
  return Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
