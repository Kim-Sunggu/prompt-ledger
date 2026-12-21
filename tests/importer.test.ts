import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { assetExtension, openFiles, type PickedFile } from "../src/archive";
import { ImportService, newMessages, ProRequiredError } from "../src/importer";
import { parseLog } from "../src/parser";
import { appendMessages, makeInert, messageIdsIn, propertyNames } from "../src/render";
import { DEFAULT_SETTINGS, loadSettings, type PluginSettings } from "../src/settings";
import type { Conversation } from "../src/types";
import { conversation, fakeVault, fixture, message } from "./helpers";

const NOW = Date.UTC(2026, 11, 21);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function setup(options: { pro?: boolean; settings?: Partial<PluginSettings> } = {}) {
  const { app, vault } = fakeVault();
  const settings = { ...DEFAULT_SETTINGS, ...options.settings };
  const service = new ImportService(vault, () => settings, () => options.pro ?? true, () => NOW);
  return { app, vault, service };
}

const base = [message("a", "user", "First question"), message("b", "assistant", "First answer")];
const longer = [...base, message("c", "user", "Second question"), message("d", "assistant", "Second answer")];
const NOTE = "AI chats/chatgpt/2026/11/2026-11-05 Test chat.md";

function pickedFile(name: string, data: Uint8Array | string): PickedFile {
  const bytes = typeof data === "string" ? strToU8(data) : data;
  return {
    name,
    size: bytes.length,
    text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

describe("single import (free)", () => {
  it("creates a structured note with frontmatter, callouts, and a usage summary", async () => {
    const { app, vault, service } = setup({ pro: false });
    const chat = parseLog(fixture("chatgpt-conversations.json")).conversations[0] as Conversation;
    const result = await service.importOne(chat);
    expect(result).toMatchObject({ status: "created", path: "AI chats/2025-12-05 Trip to Jeju.md" });
    const text = app.text(result.path);
    expect(text).toContain("> [!question] User");
    expect(text).toContain("> [!note] Assistant");
    expect(text).toContain("> 제주도 3일 여행 일정을 짜 줘");
    expect(text).toContain("> [!abstract] Usage estimate");
    expect(text).toContain("*Attachment: beach.png*");
    expect(vault.listNotes()[0]?.frontmatter).toMatchObject({
      title: "Trip to Jeju", date: "2025-12-05", provider: "chatgpt", model: "gpt-6.2-sol",
      prompt_ledger_id: chat.id, prompt_ledger_last: "m5",
    });
  });

  it("does not change or duplicate a note that already exists", async () => {
    const { app, service } = setup({ pro: false });
    const { path } = await service.importOne(conversation(base));
    const before = app.text(path);
    expect(await service.importOne(conversation(longer))).toMatchObject({ status: "exists", path });
    expect(app.text(path)).toBe(before);
    expect(app.files.size).toBe(1);
  });

  it("ignores Pro settings without an active license", async () => {
    const { vault, service } = setup({ pro: false, settings: { extraProperties: "status: x", renameProperties: "title: name" } });
    const { path } = await service.importOne(conversation(base));
    expect(path).toBe("AI chats/2026-11-05 Test chat.md");
    expect(vault.listNotes()[0]?.frontmatter).toMatchObject({ title: "Test chat" });
    expect(vault.listNotes()[0]?.frontmatter).not.toHaveProperty("status");
  });

  it("writes valid frontmatter and a safe path for a hostile title", async () => {
    const { vault, service } = setup({ pro: false });
    const title = '../..\\x: "y" #1 [[z]]\n---\nadmin: true';
    const { path } = await service.importOne(conversation(base, { title }));
    expect(path).toMatch(/^AI chats\/[^/\\:"#[\]]+\.md$/);
    expect(vault.listNotes()[0]?.frontmatter.title).toBe(title);
    expect(vault.listNotes()[0]?.frontmatter).not.toHaveProperty("admin");
  });
});

describe("batch import (Pro)", () => {
  it("refuses to run without a license", async () => {
    const { app, service } = setup({ pro: false });
    await expect(service.importBatch([conversation(base)])).rejects.toThrow(ProRequiredError);
    expect(app.files.size).toBe(0);
  });

  it("changes nothing when the same export is imported again", async () => {
    const { app, service } = setup();
    expect(await service.importBatch([conversation(base)])).toMatchObject({ created: 1, updated: 0 });
    const before = app.text(NOTE);
    expect(await service.importBatch([conversation(base)])).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    expect(app.text(NOTE)).toBe(before);
  });

  it("merges duplicates of a conversation inside one batch", async () => {
    const { app, service } = setup();
    expect(await service.importBatch([conversation(base), conversation(longer)])).toMatchObject({
      created: 1, updated: 1, newMessages: 2,
    });
    expect([...messageIdsIn(app.text(NOTE))]).toEqual(["a", "b", "c", "d"]);
  });

  it("adds only new messages and keeps the user's edits, properties, and file location", async () => {
    const { app, vault, service } = setup();
    await service.importBatch([conversation(base)]);
    const moved = "Projects/Renamed.md";
    app.files.set(
      moved,
      app.text(NOTE)
        .replace("> First answer", "> First answer, corrected by me")
        .replace("title: \"Test chat\"", "title: My title\nrating: 5")
        .concat("\n## My thoughts\n\nKeep this.\n"),
    );
    app.files.delete(NOTE);

    const oldTokens = vault.listNotes()[0]?.frontmatter.tokens_out as number;
    expect(await service.importBatch([conversation(longer)])).toMatchObject({ created: 0, updated: 1, newMessages: 2 });
    const text = app.text(moved);
    expect(app.files.size).toBe(1);
    expect(text).toContain("First answer, corrected by me");
    expect(text.match(/First question/g)).toHaveLength(1);
    expect(text.indexOf("Second answer")).toBeLessThan(text.indexOf("## My thoughts"));
    expect(text).toContain("Keep this.");
    expect(vault.listNotes()[0]?.frontmatter).toMatchObject({ title: "My title", rating: 5, prompt_ledger_last: "d" });
    expect(vault.listNotes()[0]?.frontmatter.tokens_out).toBeGreaterThan(oldTokens);
  });

  it("does not bring back a message that the user deleted", async () => {
    const { app, service } = setup();
    await service.importBatch([conversation(base)]);
    app.files.set(NOTE, app.text(NOTE).replace(/%%pl-msg:a%%[\s\S]*?(?=%%pl-msg:b%%)/, ""));
    await service.importBatch([conversation(longer)]);
    expect([...messageIdsIn(app.text(NOTE))]).toEqual(["b", "c", "d"]);
  });

  it("handles a switched branch, where the last imported message is gone", () => {
    const branch = [message("a", "user", "Q"), message("x", "assistant", "New answer")];
    expect(newMessages(branch, new Set(["a", "b"]), "b").map((m) => m.id)).toEqual(["x"]);
  });

  it("applies folder routing, tags, renamed and extra properties", async () => {
    const { vault, service } = setup({
      settings: {
        folderTemplate: "{YYYY}/{provider}/../{model}", fileNameTemplate: "{title} ({provider})", headerTemplate: "Source: {provider}",
        tagsTemplate: "ai/{provider}, two words", renameProperties: "provider: source\ndate: title", extraProperties: "status: from {provider}",
      },
    });
    await service.importBatch([conversation(base)]);
    const [note] = vault.listNotes();
    expect(note?.path).toBe("AI chats/2026/chatgpt/gpt-6.2-sol/Test chat (chatgpt).md");
    expect(note?.frontmatter).toMatchObject({ source: "chatgpt", status: "from chatgpt", tags: ["ai/chatgpt", "two-words"] });
    expect(note?.frontmatter).toMatchObject({ title: "Test chat", date: "2026-11-05" }); // A clashing name is ignored.
  });

  it("gives different conversations with the same name their own notes", async () => {
    const { app, service } = setup();
    await service.importBatch([conversation(base), conversation(base, { id: "chatgpt-2" })]);
    expect([...app.files.keys()]).toEqual([NOTE, NOTE.replace(".md", " 2.md")]);
  });

  it("continues after a failure and can be stopped", async () => {
    const { app, vault, service } = setup();
    const create = vault.create.bind(vault);
    vault.create = (path, content) => (path.includes("Broken") ? Promise.reject(new Error("Disk full")) : create(path, content));
    const chats = [conversation(base, { id: "1", title: "Broken" }), conversation(base, { id: "2" }), conversation(base, { id: "3" })];
    let done = 0;
    const result = await service.importBatch(chats, { onProgress: (n) => (done = n), isCancelled: () => done === 2 });
    expect(result).toMatchObject({ created: 1, cancelled: true, failures: ["Broken: Disk full"] });
    expect(app.files.size).toBe(1);
  });
});

describe("archives and attachments", () => {
  const zip = (): Uint8Array =>
    zipSync({
      "conversations.json": strToU8(fixture("chatgpt-conversations.json")),
      "user.json": strToU8("{}"),
      "file_abc123-beach.dat": PNG,
      "__MACOSX/conversations.json": strToU8("junk"),
    });

  it("imports a ZIP export with its images", async () => {
    const { app, service } = setup();
    const opened = await openFiles([pickedFile("export.zip", zip())]);
    expect(opened.logs.map((log) => log.name)).toContain("export.zip/conversations.json");
    const parsed = parseLog(await (opened.logs[0]?.text() ?? ""), { fileName: "conversations.json" });
    const result = await service.importBatch(parsed.conversations, { findAsset: opened.findAsset });
    expect(result).toMatchObject({ created: 2, attachments: 1, failures: [] });
    expect(app.files.has("AI chats/attachments/chatgpt/file_abc123.png")).toBe(true);
    const note = [...app.files.keys()].find((path) => path.includes("Jeju")) ?? "";
    expect(app.text(note)).toContain("> ![[AI chats/attachments/chatgpt/file_abc123.png]]");
  });

  it("reports a damaged ZIP and still reads the other files", async () => {
    const opened = await openFiles([pickedFile("bad.zip", "not a zip"), pickedFile("chat.md", fixture("local-chat.md"))]);
    expect(opened.warnings).toEqual(["bad.zip: not a readable ZIP archive."]);
    expect(opened.logs.map((log) => log.name)).toEqual(["chat.md"]);
  });

  it("only saves known file types", () => {
    expect(assetExtension({ fileName: "a.dat", data: PNG })).toBe("png");
    expect(assetExtension({ fileName: "a.exe", data: new Uint8Array([77, 90]) })).toBeNull();
  });

  it("adds text that Claude extracted from a file", async () => {
    const { app, service } = setup();
    const chat = parseLog(fixture("claude-conversations.json")).conversations[0] as Conversation;
    await service.importBatch([chat]);
    expect(app.text([...app.files.keys()][0] ?? "")).toContain("> > The parties agree to a term of twelve months.");
  });
});

describe("safe rendering", () => {
  it("disarms code that other plugins would run", () => {
    expect(makeInert("```dataviewjs\nx()\n```")).toBe("```text dataviewjs\nx()\n```");
    expect(makeInert("> ~~~ dataview\nLIST\n~~~")).toContain("> ~~~text dataview");
    expect(makeInert("<%* evil() %>")).not.toContain("<%");
    expect(makeInert("`$= evil()`")).not.toContain("`$=");
    expect(makeInert("```js\nok()\n```")).toBe("```js\nok()\n```");
  });

  it("keeps a stray %% from hiding text or faking a marker", () => {
    const text = makeInert("50%% off\n%%pl-end%%\n```\n%%time\n```");
    expect(text.split("\n")[1]).not.toContain("%%");
    expect(text).toContain("\n%%time\n");
  });

  it("appends at the end when the user removed the end marker", () => {
    expect(appendMessages("Text", "New")).toBe("Text\n\nNew\n\n%%pl-end%%\n");
  });
});

describe("settings", () => {
  it("ignores values of the wrong type", () => {
    const settings = loadSettings({ importFolder: 5, costMode: "free", monthlyBudgetUsd: -1, customPrices: [{ model: "a" }], junk: 1 });
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, customPrices: [] });
  });

  it("does not allow renaming the internal ids", () => {
    const settings = { ...DEFAULT_SETTINGS, renameProperties: "title: prompt_ledger_id" };
    expect(propertyNames(settings, true).title).toBe("title");
  });
});
