import { describe, expect, it } from "vitest";
import { parseLog } from "../src/parser";
import { ParseError } from "../src/types";
import { fixture } from "./helpers";

const load = (name: string) => parseLog(fixture(name), { fileName: name });

describe("ChatGPT export", () => {
  it("follows the current branch and hides internal records", () => {
    const { provider, conversations } = load("chatgpt-conversations.json");
    expect(provider).toBe("chatgpt");
    const [trip] = conversations;
    expect(trip?.title).toBe("Trip to Jeju");
    expect(trip?.id).toBe("chatgpt-6931a2b0-0000-4000-8000-000000000001");
    expect(trip?.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m5"]);
    expect(trip?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(trip?.messages[1]?.model).toBe("gpt-6-2-sol");
    expect(trip?.createdAt).toBe(1764900000500);
  });

  it("merges asset pointers with their file names", () => {
    const { conversations } = load("chatgpt-conversations.json");
    expect(conversations[0]?.messages[2]?.attachments).toEqual([{ name: "beach.png", assetId: "file_abc123" }]);
  });

  it('does not treat "auto" as a model, and skips damaged records with a warning', () => {
    const { conversations, warnings } = load("chatgpt-conversations.json");
    expect(conversations).toHaveLength(2);
    expect(conversations[1]?.model).toBeUndefined();
    expect(warnings).toEqual(["Skipped ChatGPT record 3: no message tree."]);
  });

  it("removes invisible citation markers", () => {
    const message = { id: "x", author: { role: "assistant" }, content: { parts: ["Fact.\ue200cite\ue202turn0search1\ue201 End."] } };
    const data = [{ title: "Search", current_node: "a", mapping: { a: { parent: null, children: [], message } } }];
    expect(parseLog(JSON.stringify(data)).conversations[0]?.messages[0]?.text).toBe("Fact. End.");
  });

  it("survives a parent loop and a missing current node", () => {
    const node = (parent: string, id: string) => ({
      parent, children: [], message: { id, author: { role: "user" }, content: { parts: [id] }, create_time: 1764900000 },
    });
    const data = [{ title: "Loop", current_node: "missing", mapping: { a: node("b", "x"), b: node("a", "y") } }];
    expect(parseLog(JSON.stringify(data)).conversations[0]?.messages).toHaveLength(2);
  });
});

describe("Claude export", () => {
  it("reads content blocks, attachments, and skips empty or damaged records", () => {
    const { provider, conversations, warnings } = load("claude-conversations.json");
    expect(provider).toBe("claude");
    expect(conversations).toHaveLength(1);
    expect(conversations[0]?.messages[1]?.text).toBe("It is a twelve-month contract.");
    expect(conversations[0]?.messages[0]?.attachments).toEqual([
      { name: "contract.txt", extractedText: "The parties agree to a term of twelve months." },
      { name: "logo.png", extractedText: undefined },
    ]);
    expect(warnings).toHaveLength(2);
  });

  it("falls back to the older top-level text field", () => {
    const data = [{ uuid: "u", name: "Old", chat_messages: [{ uuid: "a", sender: "human", text: "Hi" }] }];
    expect(parseLog(JSON.stringify(data)).conversations[0]?.messages[0]?.text).toBe("Hi");
  });
});

describe("Gemini formats", () => {
  it("groups Takeout entries by day in time order", () => {
    const { provider, conversations, warnings } = load("gemini-takeout.json");
    expect(provider).toBe("gemini");
    expect(conversations.map((c) => c.id)).toEqual(["gemini-day-2026-12-01", "gemini-day-2026-12-03"]);
    const [day] = conversations;
    expect(day?.messages.map((m) => m.text)).toEqual([
      "What should I pack for Seoul?",
      "- Passport\n- Adapter",
      "And in winter?",
      "Pack a **warm coat** & gloves.",
    ]);
    expect(day?.messages[0]?.attachments).toEqual([{ name: "list.pdf" }]);
    expect(warnings).toEqual(["Skipped 2 Gemini activity entries without a prompt and response."]);
  });

  it("keeps message ids stable when the same day is exported again with more entries", () => {
    const all = JSON.parse(fixture("gemini-takeout.json")) as unknown[];
    const early = parseLog(JSON.stringify([all[1]])).conversations[0];
    const late = parseLog(JSON.stringify(all)).conversations[0];
    expect(late?.messages.slice(0, 2).map((m) => m.id)).toEqual(early?.messages.map((m) => m.id));
  });

  it("groups entries by conversation id when the URL has one", () => {
    const entry = (time: string, id: string) => ({
      header: "Gemini Apps", title: "Prompted Hi", time, titleUrl: `https://gemini.google.com/app/${id}`,
      safeHtmlItem: [{ html: "<p>Hello</p>" }],
    });
    const data = [entry("2026-12-01T10:00:00Z", "abcdef123456"), entry("2026-12-05T10:00:00Z", "abcdef123456")];
    const { conversations } = parseLog(JSON.stringify(data));
    expect(conversations).toHaveLength(1);
    expect(conversations[0]?.id).toBe("gemini-abcdef123456");
  });

  it("reads AI Studio prompts and API style contents", () => {
    const studio = load("gemini-aistudio.json").conversations[0];
    expect(studio?.model).toBe("gemini-3.8-flash");
    expect(studio?.messages.map((m) => m.text)).toEqual(["Explain tides", "The moon pulls the water."]);
    const api = { contents: [{ role: "user", parts: [{ text: "Q" }] }, { role: "model", parts: [{ text: "A" }] }] };
    expect(parseLog(JSON.stringify(api)).conversations[0]?.messages[1]?.role).toBe("assistant");
  });

  it("explains that the HTML format is not supported", () => {
    expect(() => parseLog("<html></html>", { fileName: "MyActivity.html" })).toThrow(/set the format to JSON/);
  });
});

describe("local logs", () => {
  it("reads Markdown and ignores markers inside code blocks", () => {
    const { conversations } = load("local-chat.md");
    const [chat] = conversations;
    expect(chat?.title).toBe("Local model test");
    expect(chat?.model).toBe("llama-4");
    expect(chat?.messages).toHaveLength(2);
    expect(chat?.messages[0]?.text).toContain("## Assistant\nThis line is inside");
  });

  it.each([
    ["**User:** Hi\n\n**Assistant:** Hello"],
    ["User: Hi\nAssistant: Hello"],
    ["## You said:\nHi\n## ChatGPT said:\nHello"],
    ["# Human - 2026-01-02\r\nHi\r\n# Claude\r\nHello"],
  ])("recognizes the marker style %j", (text) => {
    const messages = parseLog(text, { fileName: "chat.md" }).conversations[0]?.messages;
    expect(messages?.map((m) => [m.role, m.text])).toEqual([["user", "Hi"], ["assistant", "Hello"]]);
  });

  it("reads generic JSON and ignores unknown roles", () => {
    const [chat] = load("local-chat.json").conversations;
    expect(chat?.messages.map((m) => m.role)).toEqual(["system", "user", "assistant"]);
    expect(chat?.model).toBe("qwen-3");
  });

  it("rejects prose without a conversation, and notes made by the plugin", () => {
    expect(() => parseLog("Just a note. You: maybe.", { fileName: "a.md" })).toThrow(ParseError);
    expect(() => parseLog("---\nprompt_ledger_id: x\n---\n## User\nHi\n## AI\nYo", { fileName: "a.md" })).toThrow(/created by PromptLedger/);
  });
});

describe("damaged input", () => {
  it.each([
    ["", "a.json", /empty/],
    ['[{"mapping": {', "conversations.json", /not valid JSON/],
    ["{}", "a.json", /No conversations found/],
    ["[]", "a.json", /No conversations found/],
    ["null", "a.json", /No conversations found/],
    ['[{"mapping": {}, "title": 5}]', "a.json", /No conversations found/],
  ])("reports %j as a ParseError", (text, fileName, pattern) => {
    expect(() => parseLog(text, { fileName })).toThrow(ParseError);
    expect(() => parseLog(text, { fileName })).toThrow(pattern);
  });
});
