import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import pkg from "../package.json";
import versions from "../versions.json";
import { POLAR_CONFIG } from "../src/license";
import PromptLedgerPlugin from "../src/main";
import * as obsidian from "./mocks/obsidian";
import { fixture } from "./helpers";

const root = (name: string): URL => new URL(`../${name}`, import.meta.url);

describe("manifest", () => {
  it("follows the submission rules for the description", () => {
    const { description } = manifest;
    expect(description.length).toBeLessThanOrEqual(250);
    expect(description.endsWith(".")).toBe(true);
    expect(description).toMatch(/^Import /);
    expect(description).not.toMatch(/this is a plugin|obsidian/i);
    expect(description).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("has a valid id and matching versions", () => {
    expect(manifest.id).toMatch(/^[a-z0-9-]+$/);
    expect(manifest.id).not.toContain("obsidian");
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).toBe(manifest.version);
    expect((versions as Record<string, string>)[manifest.version]).toBe(manifest.minAppVersion);
    expect(manifest.isDesktopOnly).toBe(false);
    expect(manifest).not.toHaveProperty("fundingUrl");
  });

  it("ships the files the directory needs, with the required disclosures", () => {
    for (const name of ["README.md", "LICENSE", "styles.css"]) expect(existsSync(root(name))).toBe(true);
    const readme = readFileSync(root("README.md"), "utf8");
    for (const text of ["Optional payments", "api.polar.sh", "No account", "telemetry", "7 days"]) {
      expect(readme).toContain(text);
    }
  });
});

describe("plugin", () => {
  // The tests must pass before and after the maintainer fills in the real Polar values.
  const originalConfig = { ...POLAR_CONFIG };
  let app: obsidian.FakeApp;
  let plugin: PromptLedgerPlugin & obsidian.Plugin;

  const start = async (): Promise<void> => {
    plugin = new (PromptLedgerPlugin as unknown as new (a: unknown, m: unknown) => typeof plugin)(app, manifest);
    await plugin.onload();
    app.layoutReady.splice(0).forEach((callback) => callback());
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  beforeEach(async () => {
    vi.stubGlobal("window", globalThis);
    app = new obsidian.FakeApp();
    obsidian.network.calls.length = 0;
    obsidian.opened.length = 0;
    await start();
  });

  afterEach(() => {
    Object.assign(POLAR_CONFIG, originalConfig);
    vi.unstubAllGlobals();
  });

  it("starts without any network request and registers commands without the plugin id", () => {
    expect(obsidian.network.calls).toEqual([]);
    expect(plugin.commands.map((command) => command.id)).toEqual([
      "import-conversation", "batch-import", "open-dashboard", "create-report", "recalculate-costs",
    ]);
    for (const command of plugin.commands) expect(command.id).not.toContain(manifest.id);
  });

  it("imports for free, and only explains Pro when a Pro command is used", async () => {
    const parsed = plugin.parse("conversations.json", fixture("chatgpt-conversations.json"));
    await plugin.importer.importOne(parsed.conversations[0]!);
    expect(app.files.size).toBe(1);
    plugin.commands.find((command) => command.id === "batch-import")?.callback();
    expect(obsidian.opened).toEqual(["UpgradeModal"]);
    expect(obsidian.network.calls).toEqual([]);
  });

  it("activates through requestUrl, keeps the key in the keychain, and unlocks Pro", async () => {
    Object.assign(POLAR_CONFIG, { apiBase: "https://api.polar.sh", organizationId: "org-1", benefitId: "" });
    obsidian.network.respond = () => ({
      status: 200,
      text: JSON.stringify({ id: "act-1", license_key: { status: "granted", benefit_id: "b", customer_id: "c" } }),
    });
    expect(await plugin.license.activate("KEY-1", plugin.deviceLabel())).toEqual({ ok: true });
    expect(obsidian.network.calls).toEqual([
      {
        url: "https://api.polar.sh/v1/customer-portal/license-keys/activate",
        body: { key: "KEY-1", organization_id: "org-1", label: "Obsidian on Linux" },
      },
    ]);
    expect(app.secrets.get("prompt-ledger-license-key")).toBe("KEY-1");
    expect(JSON.stringify(plugin.data)).not.toContain("KEY-1");
    plugin.commands.find((command) => command.id === "batch-import")?.callback();
    expect(obsidian.opened).toEqual(["BatchModal"]);
    await start(); // After a restart the license is restored from local storage.
    expect(plugin.license.isProActive()).toBe(true);
    expect(obsidian.network.calls).toHaveLength(1);
  });

  it("falls back to data.json when the keychain fails", async () => {
    Object.assign(POLAR_CONFIG, { apiBase: "https://api.polar.sh", organizationId: "org-1", benefitId: "" });
    app.secretStorage.setSecret = () => {
      throw new Error("No keychain");
    };
    await plugin.license.activate("KEY-2", "Test");
    expect(plugin.data).toMatchObject({ licenseKeyFallback: "KEY-2" });
  });
});

describe.runIf(existsSync(root("main.js")))("built main.js", () => {
  it("loads as a CommonJS module and uses no Node or Electron module", () => {
    const code = readFileSync(root("main.js"), "utf8");
    const required: string[] = [];
    const module = { exports: {} as { default?: unknown } };
    runInNewContext(code, {
      module, exports: module.exports, crypto, TextEncoder, TextDecoder, URL, Worker: undefined, window: {}, console,
      require: (name: string) => {
        required.push(name);
        if (name !== "obsidian") return createRequire(import.meta.url)(name) as unknown;
        return obsidian;
      },
    });
    expect([...new Set(required)]).toEqual(["obsidian"]);
    expect(typeof module.exports.default).toBe("function");
  });
});
