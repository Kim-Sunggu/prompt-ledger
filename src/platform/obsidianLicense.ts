import { Platform, requestUrl, type App } from "obsidian";
import type { CacheStore, HttpTransport, KeyStore } from "../license";

const TIMEOUT = 15_000;
const SECRET_ID = "prompt-ledger-license-key";
const CACHE_KEY = "prompt-ledger-license";

/**
 * The only network access of the plugin. requestUrl works on desktop and mobile. It is called only
 * after the user has entered a license key.
 */
export const polarTransport: HttpTransport = async (url, body) => {
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error("timed out")), TIMEOUT);
  });
  try {
    const response = await Promise.race([
      requestUrl({
        url,
        method: "POST",
        contentType: "application/json",
        headers: { Accept: "application/json" },
        body: JSON.stringify(body),
        throw: false,
      }),
      timeout,
    ]);
    return { status: response.status, body: response.text };
  } finally {
    window.clearTimeout(timer);
  }
};

/** Keeps the key in Obsidian's keychain, and in the plugin's data.json only if that fails. */
export class ObsidianKeyStore implements KeyStore {
  constructor(
    private readonly app: App,
    private readonly fallback: { get(): string; set(value: string): Promise<void> },
  ) {}

  get(): string | null {
    try {
      const key = this.app.secretStorage.getSecret(SECRET_ID);
      if (key) return key;
    } catch {
      // The keychain is not available on this system.
    }
    return this.fallback.get() || null;
  }

  async set(key: string): Promise<void> {
    try {
      this.app.secretStorage.setSecret(SECRET_ID, key);
      if (this.app.secretStorage.getSecret(SECRET_ID) === key) {
        if (this.fallback.get() !== "") await this.fallback.set("");
        return;
      }
    } catch {
      // Fall through to data.json.
    }
    await this.fallback.set(key);
  }

  async clear(): Promise<void> {
    try {
      // The keychain API has no delete method, so the value is overwritten.
      if (this.app.secretStorage.getSecret(SECRET_ID)) this.app.secretStorage.setSecret(SECRET_ID, "");
    } catch {
      // Nothing was stored there.
    }
    if (this.fallback.get() !== "") await this.fallback.set("");
  }
}

/**
 * Stores the license state in Obsidian's local storage instead of data.json. An activation belongs
 * to one device, and data.json is copied to other devices by sync services.
 */
export function localCacheStore(app: App): CacheStore {
  return {
    load: () => app.loadLocalStorage(CACHE_KEY) as unknown,
    save: (cache) => app.saveLocalStorage(CACHE_KEY, cache),
  };
}

/** A generic label. Never contains the host name, user name, or vault name. */
export function defaultDeviceLabel(): string {
  const system = Platform.isIosApp
    ? "iOS"
    : Platform.isAndroidApp
      ? "Android"
      : Platform.isMacOS
        ? "macOS"
        : Platform.isWin
          ? "Windows"
          : "Linux";
  return `Obsidian on ${system}`;
}
