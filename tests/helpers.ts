import { readFileSync } from "node:fs";
import type { App } from "obsidian";
import type { VaultPort } from "../src/importer";
import { ObsidianVault } from "../src/platform/obsidianVault";
import type { ChatMessage, Conversation } from "../src/types";
import { FakeApp } from "./mocks/obsidian";

export const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

export function fakeVault(): { app: FakeApp; vault: VaultPort } {
  const app = new FakeApp();
  return { app, vault: new ObsidianVault(app as unknown as App) };
}

export function message(id: string, role: ChatMessage["role"], text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role, text, createdAt: null, attachments: [], ...extra };
}

export function conversation(messages: ChatMessage[], extra: Partial<Conversation> = {}): Conversation {
  return {
    id: "chatgpt-1",
    provider: "chatgpt",
    title: "Test chat",
    createdAt: Date.UTC(2026, 10, 5, 9, 0),
    updatedAt: null,
    model: "gpt-6.2-sol",
    messages,
    ...extra,
  };
}
