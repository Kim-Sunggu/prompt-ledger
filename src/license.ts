/**
 * Polar.sh license keys for the optional Pro features.
 *
 * API facts, checked 2026-12-21 against Polar's docs (summary and links in docs/POLAR_SETUP.md):
 *  - Public clients call /v1/customer-portal/license-keys/{activate,validate,deactivate} with no
 *    token. Every request needs organization_id.
 *  - validate answers 200 only for a usable key. A revoked, disabled, expired, or unknown key, a
 *    missing activation, or a benefit mismatch all answer 404 with { error: "ResourceNotFound" }.
 *  - activate answers 403 when the key is not usable, when the activation limit is reached, or when
 *    the benefit has no activation limit configured.
 *  - deactivate answers 204 with no body.
 *
 * This module has no Obsidian import. HTTP, storage, and the clock are injected.
 */
import { asString, errorMessage, isRecord, nonEmpty } from "./utils";

// ---------------------------------------------------------------------------------------------
// TODO(maintainer): fill in the first three values after creating the product on Polar.
// They are public identifiers, not secrets. Never put a Polar access token in this repository.
// ---------------------------------------------------------------------------------------------
export interface PolarConfig {
  apiBase: string;
  /** Polar dashboard > Settings > Identifiers. While empty, activation is switched off. */
  organizationId: string;
  /** Id of the License Keys benefit. Optional, but stops keys for other products from working. */
  benefitId: string;
  /** Checkout link of the $19 product. While empty, the purchase button is hidden. */
  checkoutUrl: string;
}

export const POLAR_CONFIG: PolarConfig = {
  apiBase: "https://api.polar.sh", // Sandbox: https://sandbox-api.polar.sh
  organizationId: "f83a0709-3db4-4e6e-b914-1b1b3edc84be",
  benefitId: "80dbf33f-2759-4719-be5f-f9d8798db273",
  checkoutUrl: "https://buy.polar.sh/polar_cl_8dYCmqOLrDniLLLqGrFTUsQQL7UHNDomFME660xX6tU",
};

export const HOUR = 60 * 60 * 1000;
export const REVALIDATE_AFTER = 24 * HOUR;
export const OFFLINE_GRACE = 7 * 24 * HOUR;
/** Wait at least this long between automatic attempts while Polar cannot be reached. */
const RETRY_AFTER = HOUR;

export interface HttpResponse {
  status: number;
  body: string;
}
/** Sends a JSON POST request. Rejects when the network is unavailable. */
export type HttpTransport = (url: string, body: Record<string, unknown>) => Promise<HttpResponse>;

export interface KeyStore {
  get(): string | null;
  set(key: string): void | Promise<void>;
  clear(): void | Promise<void>;
}

export interface CacheStore {
  load(): unknown;
  save(cache: LicenseCache | null): void | Promise<void>;
}

export type KeyStatus = "granted" | "revoked" | "disabled" | "invalid";

/** What is remembered between sessions. The key itself is stored separately. */
export interface LicenseCache {
  version: 1;
  /** SHA-256 of the key, so a swapped key is noticed. */
  keyHash: string;
  activationId: string | null;
  status: KeyStatus;
  /** Last time Polar confirmed the key. */
  validatedAt: number;
  /** Last time a check was attempted, whether or not Polar could be reached. */
  attemptedAt: number;
  /** Polar customer id. Name and email are deliberately not stored. */
  customerId: string | null;
  /** Polar's reason for the last rejection. */
  reason: string | null;
}

export type LicenseState =
  | { kind: "none" }
  | { kind: "active"; validatedAt: number }
  | { kind: "grace"; validatedAt: number; endsAt: number }
  | { kind: "offline-expired"; validatedAt: number }
  | { kind: "locked"; reason: string };

export type LicenseResult = { ok: true } | { ok: false; message: string };

export interface LicenseDeps {
  transport: HttpTransport;
  keyStore: KeyStore;
  cacheStore: CacheStore;
  config?: PolarConfig;
  now?: () => number;
}

type CallResult =
  | { kind: "ok"; data: unknown }
  | { kind: "rejected"; status: number; detail: string }
  | { kind: "unavailable"; detail: string };

export class LicenseManager {
  private cache: LicenseCache | null = null;
  private key: string | null = null;
  private readonly config: PolarConfig;
  private readonly now: () => number;
  private refreshing: Promise<LicenseState> | null = null;

  constructor(private readonly deps: LicenseDeps) {
    this.config = deps.config ?? POLAR_CONFIG;
    this.now = deps.now ?? Date.now;
  }

  get isConfigured(): boolean {
    return this.config.organizationId !== "";
  }

  get checkoutUrl(): string {
    return this.config.checkoutUrl;
  }

  /** Loads the stored state. Makes no network request. */
  async init(): Promise<void> {
    this.cache = parseCache(this.deps.cacheStore.load());
    this.key = nonEmpty(this.deps.keyStore.get()) ?? null;
    if (this.cache && (!this.key || (await sha256(this.key)) !== this.cache.keyHash)) {
      this.cache = null; // The key was removed or replaced outside the plugin.
    }
  }

  getState(): LicenseState {
    const cache = this.cache;
    if (!cache) return { kind: "none" };
    if (cache.status !== "granted") {
      return { kind: "locked", reason: cache.reason ?? "Polar no longer accepts this license key." };
    }
    const age = this.now() - cache.validatedAt;
    // A clock that was set back must not extend the grace period.
    if (age < -REVALIDATE_AFTER || age >= OFFLINE_GRACE) {
      return { kind: "offline-expired", validatedAt: cache.validatedAt };
    }
    if (age < REVALIDATE_AFTER) return { kind: "active", validatedAt: cache.validatedAt };
    return { kind: "grace", validatedAt: cache.validatedAt, endsAt: cache.validatedAt + OFFLINE_GRACE };
  }

  /** The only switch for Pro features. Works offline and never makes a request. */
  isProActive(): boolean {
    const { kind } = this.getState();
    return kind === "active" || kind === "grace";
  }

  async activate(rawKey: string, deviceLabel: string): Promise<LicenseResult> {
    const key = rawKey.trim();
    if (key === "") return { ok: false, message: "Enter a license key first." };
    if (!this.isConfigured) {
      return { ok: false, message: "This build has no Polar organization id, so keys cannot be activated yet." };
    }
    const keyHash = await sha256(key);

    // Reuse this device's activation if there is one, instead of using up another slot.
    if (this.cache?.keyHash === keyHash && this.cache.activationId) {
      const check = await this.validate(key, this.cache.activationId);
      if (check.kind === "ok") {
        await this.accept(key, keyHash, this.cache.activationId, check.data);
        return { ok: true };
      }
      if (check.kind === "unavailable") return { ok: false, message: check.detail };
    }

    const result = await this.call("activate", {
      key,
      organization_id: this.config.organizationId,
      label: deviceLabel.trim() || "Obsidian",
    });
    if (result.kind === "unavailable") return { ok: false, message: result.detail };

    if (result.kind === "rejected") {
      if (result.status === 403) {
        // A key without an activation limit cannot be activated, but it can be validated as is.
        const check = await this.validate(key, null);
        if (check.kind === "ok" && isRecord(check.data) && check.data.limit_activations === null) {
          await this.accept(key, keyHash, null, check.data);
          return { ok: true };
        }
      }
      return { ok: false, message: explain(result) };
    }

    const data = result.data;
    const activationId = isRecord(data) ? nonEmpty(data.id) : undefined;
    const license = isRecord(data) && isRecord(data.license_key) ? data.license_key : null;
    if (!activationId || !license) {
      return { ok: false, message: "Polar sent an unexpected answer. Try again later." };
    }
    if (license.status !== "granted" || !this.matchesBenefit(license.benefit_id)) {
      await this.call("deactivate", this.identify(key, activationId)); // Free the slot again.
      return { ok: false, message: "This license key does not belong to PromptLedger Pro." };
    }
    await this.accept(key, keyHash, activationId, license);
    return { ok: true };
  }

  /**
   * Checks the key again when the last confirmation is more than 24 hours old. If Polar cannot be
   * reached nothing changes, and the 7-day grace period keeps running. A rejection locks Pro at once.
   */
  refresh(force = false): Promise<LicenseState> {
    this.refreshing ??= this.doRefresh(force).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(force: boolean): Promise<LicenseState> {
    const { cache, key } = this;
    if (!cache || !key || !this.isConfigured) return this.getState();
    if (!force) {
      const now = this.now();
      const fresh = Math.abs(now - cache.validatedAt) < REVALIDATE_AFTER;
      const justTried = Math.abs(now - cache.attemptedAt) < RETRY_AFTER;
      if (cache.status !== "granted" || fresh || justTried) return this.getState();
    }
    const result = await this.validate(key, cache.activationId);
    if (this.cache !== cache) return this.getState(); // The user changed the license meanwhile.
    if (result.kind === "ok") {
      await this.accept(key, cache.keyHash, cache.activationId, result.data);
    } else if (result.kind === "rejected") {
      await this.save({
        ...cache,
        status: statusFrom(result.detail),
        attemptedAt: this.now(),
        reason: explain(result),
      });
    } else {
      await this.save({ ...cache, attemptedAt: this.now() });
    }
    return this.getState();
  }

  /** Frees the activation slot on Polar, then forgets the key on this device. */
  async deactivate(): Promise<LicenseResult> {
    if (this.key && this.cache?.activationId && this.isConfigured) {
      const result = await this.call("deactivate", this.identify(this.key, this.cache.activationId));
      // Rejected means the activation is already gone, which is what the user wants.
      if (result.kind === "unavailable") {
        return { ok: false, message: `${result.detail} The license was kept, so you can try again.` };
      }
    }
    this.key = null;
    await this.deps.keyStore.clear();
    await this.save(null);
    return { ok: true };
  }

  private identify(key: string, activationId: string): Record<string, unknown> {
    return { key, organization_id: this.config.organizationId, activation_id: activationId };
  }

  private matchesBenefit(benefitId: unknown): boolean {
    return this.config.benefitId === "" || benefitId === this.config.benefitId;
  }

  private async validate(key: string, activationId: string | null): Promise<CallResult> {
    const body: Record<string, unknown> = { key, organization_id: this.config.organizationId };
    if (activationId) body.activation_id = activationId;
    if (this.config.benefitId) body.benefit_id = this.config.benefitId;
    const result = await this.call("validate", body);
    if (result.kind !== "ok") return result;
    const status = isRecord(result.data) ? asString(result.data.status) : undefined;
    if (status === "granted") return result;
    // Polar documents "granted" as the only status of a 200 answer. This is a safety net.
    if (status === "revoked" || status === "disabled") {
      return { kind: "rejected", status: 200, detail: `License key is ${status}.` };
    }
    return { kind: "unavailable", detail: "Polar sent an unexpected answer. Try again later." };
  }

  private async call(
    action: "activate" | "validate" | "deactivate",
    body: Record<string, unknown>,
  ): Promise<CallResult> {
    let response: HttpResponse;
    try {
      response = await this.deps.transport(
        `${this.config.apiBase}/v1/customer-portal/license-keys/${action}`,
        body,
      );
    } catch (error) {
      return { kind: "unavailable", detail: `Could not reach Polar (${errorMessage(error)}).` };
    }
    const data = parseJson(response.body);
    if (response.status === 204) return { kind: "ok", data: null };
    if (response.status === 200) return { kind: "ok", data };
    // Only Polar's own error format counts as a rejection. A proxy or a hotel login page that
    // answers 403 or 404 must not lock a paying customer out.
    if ([400, 403, 404].includes(response.status) && isRecord(data) && typeof data.error === "string") {
      return { kind: "rejected", status: response.status, detail: asString(data.detail) ?? data.error };
    }
    if (response.status === 422) {
      return { kind: "unavailable", detail: "Polar could not read the request. Check the key for typos." };
    }
    return { kind: "unavailable", detail: `Polar is not available right now (HTTP ${response.status}).` };
  }

  private async accept(
    key: string,
    keyHash: string,
    activationId: string | null,
    license: unknown,
  ): Promise<void> {
    if (this.key !== key) await this.deps.keyStore.set(key);
    this.key = key;
    const now = this.now();
    await this.save({
      version: 1,
      keyHash,
      activationId,
      status: "granted",
      validatedAt: now,
      attemptedAt: now,
      customerId: isRecord(license) ? (nonEmpty(license.customer_id) ?? null) : null,
      reason: null,
    });
  }

  private async save(cache: LicenseCache | null): Promise<void> {
    this.cache = cache;
    await this.deps.cacheStore.save(cache);
  }
}

function explain(result: { status: number; detail: string }): string {
  const detail = result.detail.trim().replace(/\.?$/, ".");
  if (result.status === 403) {
    return `Polar refused the activation: ${detail} If all your devices are in use, deactivate one of them first.`;
  }
  return `Polar does not accept this license key: ${detail}`;
}

/** Polar sends one 404 for every reason, so the exact status is only known if the detail names it. */
function statusFrom(detail: string): KeyStatus {
  if (/revoked/i.test(detail)) return "revoked";
  if (/disabled/i.test(detail)) return "disabled";
  return "invalid";
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Validates stored data. Anything damaged counts as "no license", never as an active one. */
export function parseCache(raw: unknown): LicenseCache | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  const { keyHash, activationId, status, validatedAt, attemptedAt, customerId, reason } = raw;
  if (typeof keyHash !== "string" || !/^[0-9a-f]{64}$/.test(keyHash)) return null;
  if (status !== "granted" && status !== "revoked" && status !== "disabled" && status !== "invalid") return null;
  if (typeof validatedAt !== "number" || !Number.isFinite(validatedAt)) return null;
  return {
    version: 1,
    keyHash,
    activationId: nonEmpty(activationId) ?? null,
    status,
    validatedAt,
    attemptedAt: typeof attemptedAt === "number" && Number.isFinite(attemptedAt) ? attemptedAt : validatedAt,
    customerId: nonEmpty(customerId) ?? null,
    reason: nonEmpty(reason) ?? null,
  };
}

/** Uses Web Crypto, which is available on desktop and mobile, instead of Node's crypto module. */
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
