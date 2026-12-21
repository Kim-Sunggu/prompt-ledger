import { beforeEach, describe, expect, it } from "vitest";
import {
  HOUR, LicenseManager, OFFLINE_GRACE, parseCache, sha256, type HttpResponse, type LicenseCache, type PolarConfig,
} from "../src/license";

const DAY = 24 * HOUR;
const KEY = "PLEDGER-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA";
const CONFIG: PolarConfig = {
  apiBase: "https://api.polar.sh", organizationId: "org-1", benefitId: "benefit-1", checkoutUrl: "",
};
const license = { id: "lk-1", status: "granted", benefit_id: "benefit-1", customer_id: "cus-1", limit_activations: 3 };

const json = (status: number, data: unknown): HttpResponse => ({ status, body: JSON.stringify(data) });
const activated = json(200, { id: "act-1", license_key_id: "lk-1", label: "Mac", meta: {}, license_key: license });
const valid = json(200, { ...license, activation: { id: "act-1" } });
const notFound = (detail = "License key not found."): HttpResponse => json(404, { error: "ResourceNotFound", detail });

let now: number;
let stored: { key: string | null; cache: unknown };
let calls: { action: string; body: Record<string, unknown> }[];
let respond: (action: string) => HttpResponse;

async function start(config: PolarConfig = CONFIG): Promise<LicenseManager> {
  const manager = new LicenseManager({
    config,
    now: () => now,
    transport: async (url, body) => {
      const action = url.split("/").pop() ?? "";
      expect(url).toBe(`https://api.polar.sh/v1/customer-portal/license-keys/${action}`);
      calls.push({ action, body });
      return respond(action);
    },
    keyStore: {
      get: () => stored.key,
      set: (key) => void (stored.key = key),
      clear: () => void (stored.key = null),
    },
    // A JSON round trip proves that the state survives a restart.
    cacheStore: { load: () => stored.cache, save: (cache) => void (stored.cache = JSON.parse(JSON.stringify(cache))) },
  });
  await manager.init();
  return manager;
}

async function startActivated(): Promise<LicenseManager> {
  const manager = await start();
  expect(await manager.activate(KEY, "Mac")).toEqual({ ok: true });
  calls = [];
  return manager;
}

const offline = (): HttpResponse => {
  throw new Error("ERR_INTERNET_DISCONNECTED");
};

beforeEach(() => {
  now = Date.UTC(2026, 11, 21);
  stored = { key: null, cache: null };
  calls = [];
  respond = (action) => (action === "activate" ? activated : valid);
});

describe("activation", () => {
  it("sends only the documented fields and stores the result", async () => {
    const manager = await start();
    expect(manager.isProActive()).toBe(false);
    expect(await manager.activate(`  ${KEY}\n`, "Mac")).toEqual({ ok: true });
    expect(calls).toEqual([{ action: "activate", body: { key: KEY, organization_id: "org-1", label: "Mac" } }]);
    expect(manager.isProActive()).toBe(true);
    expect(stored.key).toBe(KEY);
    expect(stored.cache).toEqual({
      version: 1, keyHash: await sha256(KEY), activationId: "act-1", status: "granted",
      validatedAt: now, attemptedAt: now, customerId: "cus-1", reason: null,
    });
    expect(JSON.stringify(stored.cache)).not.toContain(KEY);
  });

  it("makes no request without an organization id or without a key", async () => {
    const unconfigured = await start({ ...CONFIG, organizationId: "" });
    expect((await unconfigured.activate(KEY, "Mac")).ok).toBe(false);
    expect((await (await start()).activate("   ", "Mac")).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("reports a reached activation limit", async () => {
    respond = (action) =>
      action === "activate"
        ? json(403, { error: "NotPermitted", detail: "License key activation limit already reached" })
        : notFound();
    const result = await (await start()).activate(KEY, "Mac");
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("limit already reached") as string });
    expect(stored.key).toBeNull();
  });

  it("accepts a key whose benefit has no activation limit", async () => {
    respond = (action) =>
      action === "activate"
        ? json(403, { error: "NotPermitted", detail: "License key does not support activations." })
        : json(200, { ...license, limit_activations: null });
    const manager = await start();
    expect(await manager.activate(KEY, "Mac")).toEqual({ ok: true });
    expect(manager.isProActive()).toBe(true);
    expect((stored.cache as LicenseCache).activationId).toBeNull();
  });

  it("rejects a key of another product and frees its activation", async () => {
    respond = (action) =>
      action === "activate"
        ? json(200, { id: "act-9", license_key: { ...license, benefit_id: "other" } })
        : { status: 204, body: "" };
    const manager = await start();
    expect((await manager.activate(KEY, "Mac")).ok).toBe(false);
    expect(manager.isProActive()).toBe(false);
    expect(calls[1]).toEqual({ action: "deactivate", body: { key: KEY, organization_id: "org-1", activation_id: "act-9" } });
  });

  it("does not use a second slot when the same key is activated again", async () => {
    const manager = await startActivated();
    expect(await manager.activate(KEY, "Mac")).toEqual({ ok: true });
    expect(calls.map((call) => call.action)).toEqual(["validate"]);
  });
});

describe("revalidation", () => {
  it("waits 24 hours, then validates online and renews the date", async () => {
    const manager = await startActivated();
    now += 23 * HOUR;
    await manager.refresh();
    expect(calls).toEqual([]);
    now += 2 * HOUR;
    expect(manager.getState().kind).toBe("grace");
    expect((await manager.refresh()).kind).toBe("active");
    expect(calls).toEqual([
      { action: "validate", body: { key: KEY, organization_id: "org-1", activation_id: "act-1", benefit_id: "benefit-1" } },
    ]);
    expect((stored.cache as LicenseCache).validatedAt).toBe(now);
  });

  it("stays active offline within the 7-day grace period", async () => {
    const manager = await startActivated();
    respond = offline;
    now += 6 * DAY;
    expect((await manager.refresh()).kind).toBe("grace");
    expect(manager.isProActive()).toBe(true);
  });

  it("locks after the grace period and unlocks once Polar can be reached", async () => {
    const manager = await startActivated();
    respond = offline;
    now += OFFLINE_GRACE;
    expect((await manager.refresh()).kind).toBe("offline-expired");
    expect(manager.isProActive()).toBe(false);
    respond = () => valid;
    now += 2 * HOUR;
    expect((await manager.refresh()).kind).toBe("active");
  });

  it("does not extend the grace period when the clock is set back", async () => {
    const manager = await startActivated();
    now -= 30 * DAY;
    expect(manager.isProActive()).toBe(false);
  });

  it("does not retry more than once an hour while offline", async () => {
    const manager = await startActivated();
    respond = offline;
    now += 2 * DAY;
    await manager.refresh();
    await manager.refresh();
    expect(calls).toHaveLength(1);
  });

  it("locks at once when Polar rejects a revoked key, and stays locked after a restart", async () => {
    const manager = await startActivated();
    respond = () => notFound("License key has been revoked.");
    now += 25 * HOUR;
    expect(await manager.refresh()).toMatchObject({ kind: "locked" });
    expect(manager.isProActive()).toBe(false);
    expect((stored.cache as LicenseCache).status).toBe("revoked");
    const restarted = await start();
    expect(restarted.getState().kind).toBe("locked");
    respond = () => valid;
    expect((await restarted.refresh(true)).kind).toBe("active"); // "Check now" after support restored the key.
  });

  it.each(["revoked", "disabled"])("also locks if a 200 answer says the key is %s", async (status) => {
    const manager = await startActivated();
    respond = () => json(200, { ...license, status });
    await manager.refresh(true);
    expect(manager.getState().kind).toBe("locked");
    expect((stored.cache as LicenseCache).status).toBe(status);
  });

  it.each([
    ["server error", json(500, { error: "InternalServerError" })],
    ["rate limit", json(429, { detail: "Too many requests" })],
    ["login page of a public network", { status: 200, body: "<html>Please log in</html>" }],
    ["404 page of a proxy", { status: 404, body: "<html>Not found</html>" }],
  ])("treats a %s as offline, not as a rejection", async (_name, answer) => {
    const manager = await startActivated();
    respond = () => answer;
    now += 2 * DAY;
    expect((await manager.refresh()).kind).toBe("grace");
    expect(manager.isProActive()).toBe(true);
  });
});

describe("stored state", () => {
  it("restores an active license after a restart without a request", async () => {
    await startActivated();
    now += 3 * DAY;
    expect((await start()).isProActive()).toBe(true);
    expect(calls).toEqual([]);
  });

  it("ignores the cache when the key is missing or different", async () => {
    await startActivated();
    stored.key = "ANOTHER-KEY";
    expect((await start()).isProActive()).toBe(false);
    stored.key = null;
    expect((await start()).getState().kind).toBe("none");
  });

  it("treats damaged cache data as no license", () => {
    const good: LicenseCache = {
      version: 1, keyHash: "a".repeat(64), activationId: null, status: "granted",
      validatedAt: 1, attemptedAt: 1, customerId: null, reason: null,
    };
    expect(parseCache(JSON.parse(JSON.stringify(good)))).toEqual(good);
    for (const bad of [
      null, "x", [], {}, { ...good, version: 2 }, { ...good, keyHash: "short" },
      { ...good, status: "lifetime" }, { ...good, validatedAt: "soon" }, { ...good, validatedAt: Infinity },
    ]) {
      expect(parseCache(bad)).toBeNull();
    }
  });
});

describe("deactivation", () => {
  it("frees the slot and forgets the key", async () => {
    const manager = await startActivated();
    respond = () => ({ status: 204, body: "" });
    expect(await manager.deactivate()).toEqual({ ok: true });
    expect(calls[0]?.action).toBe("deactivate");
    expect(stored).toEqual({ key: null, cache: null });
  });

  it("keeps the license when Polar cannot be reached", async () => {
    const manager = await startActivated();
    respond = offline;
    expect((await manager.deactivate()).ok).toBe(false);
    expect(manager.isProActive()).toBe(true);
  });
});
