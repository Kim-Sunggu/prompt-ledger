# PromptLedger

Turn your ChatGPT, Claude, and Gemini conversations into notes you own, and see roughly what they would have cost through the API. Everything runs on your device.

**Pricing label: Optional payments.** Importing single conversations is free and has no limit. Batch import, the cost dashboard, and reports need a one-time Pro license.

## What it does

- Imports conversations from ChatGPT, Claude, Gemini, and local Markdown or JSON logs.
- Writes each conversation as a normal Markdown note with properties and one callout per message.
- Estimates tokens and API-equivalent cost for each conversation.
- With Pro, imports whole exports, adds only new messages later, and reports costs by month, model, provider, and tag.

## Install

After the plugin is listed in the community directory: open **Settings > Community plugins > Browse**, search for PromptLedger, and select **Install**, then **Enable**.

To install it by hand, copy `main.js`, `manifest.json`, and `styles.css` into `<your vault>/.obsidian/plugins/prompt-ledger/`, restart Obsidian, and enable the plugin. PromptLedger needs Obsidian 1.11.4 or later.

## Get your conversations

| Source | How to export | File to import |
| --- | --- | --- |
| ChatGPT | Settings > Data controls > Export data | `conversations.json` from the ZIP archive |
| Claude | Settings > Privacy > Export data | `conversations.json` from the ZIP archive |
| Gemini | Google Takeout > My Activity > Gemini Apps, **with the format set to JSON** | `MyActivity.json` from the ZIP archive |
| Google AI Studio | Download the prompt file from Google Drive | The downloaded file, renamed to end in `.json` |
| Local logs | Any Markdown file with turns marked by headings such as `## User` and `## Assistant`, or by `User:` and `Assistant:` | The `.md` or `.txt` file |
| Other tools | JSON with a `messages` list of `role` and `content` | The `.json` file |

Menu names in these services can change.

## Use it

1. Run **PromptLedger: Import a conversation** from the command palette, or select the receipt icon in the ribbon.
2. Choose a file from your device or a log that is already in your vault.
3. If the file has several conversations, pick one.

The note looks like this:

```markdown
---
title: "Trip to Jeju"
date: 2026-12-05
provider: "chatgpt"
model: "gpt-6.2-sol"
model_assumed: false
tokens_in: 8
tokens_out: 13
est_cost_usd: 0.000146
prompt_ledger_last: "..."
prompt_ledger_id: "chatgpt-..."
---

> [!question] User · 2026-12-05 02:00
> Plan three days in Jeju.

> [!note] Assistant · 2026-12-05 02:00
> Day 1: Seongsan. Day 2: Hallasan. Day 3: Hyeopjae.
```

Lines such as `%%pl-msg:...%%` are Obsidian comments. They are hidden in reading view, and they are how a later import recognizes messages it already added. You can edit everything around them.

## Free and Pro

| | Free | Pro |
| --- | :---: | :---: |
| Import one conversation at a time from ChatGPT, Claude, Gemini, Markdown, or JSON | Yes | Yes |
| Notes with callouts and properties | Yes | Yes |
| Token and cost estimate in every note | Yes | Yes |
| Batch import from ZIP archives, several files, or a folder | | Yes |
| Update existing notes with new messages and keep your edits | | Yes |
| Cost dashboard by month, model, provider, and tag | | Yes |
| Monthly budget warning | | Yes |
| Weekly and monthly reports as Markdown or CSV | | Yes |
| Folder routing, note names, header text, tags, renamed and extra properties | | Yes |
| Editable price table | | Yes |
| Images from ChatGPT exports, and text that Claude extracted from files | | Yes |

**Early supporter price: $19, once.** The planned regular price is $29. There is no subscription.

After buying, open **Settings > PromptLedger**, paste your license key, and select **Activate**. If Pro is ever inactive, your notes stay exactly as they are and all free features keep working.

## Network use, accounts, and privacy

- **Conversations never leave your device.** Parsing, token counting, cost estimates, and reports are all local.
- **No account is needed.** Buying Pro asks for an email address at the Polar checkout, nothing more.
- **There is no telemetry, no analytics, and no advertising.**
- **One remote service is used, and only for Pro licenses: `api.polar.sh`.** The plugin does not contact it unless you enter a license key.

| When | What is sent to api.polar.sh |
| --- | --- |
| You select **Activate** | License key, seller id, and a device label such as "Obsidian on Windows", which you can edit |
| About once every 24 hours while Pro is active, or when you select **Check now** | License key, seller id, product id, and activation id |
| You select **Deactivate** | License key, seller id, and activation id |

Pro keeps working offline for 7 days after the last successful check. After that it pauses until the next check succeeds. If Polar reports that a key is no longer valid, Pro locks right away.

- **Where the key is stored:** in Obsidian's keychain. If the keychain is not available, the key is stored as plain text in the plugin's `data.json` file.
- **Files outside your vault:** the plugin reads only the files or the folder you choose in the file dialog. It needs them to import your exports.
- **Remote images:** if an imported message contains a link to an image on the web, Obsidian itself loads that image when you view the note, as it does for any note.

## About the estimates

- **Token counts are approximate.** The plugin uses character counts, not the tokenizer of each vendor. Expect noticeable differences, mostly for code and for languages other than English.
- **Costs are what the same messages would cost at API list prices.** They are not what you paid if you use a subscription such as ChatGPT Plus or Claude Pro.
- By default, every reply is charged for the whole conversation before it, because that is how chat APIs bill. This is an upper estimate. You can switch to counting each message once.
- Hidden reasoning tokens, images, cached input, batch discounts, and long-context surcharges are not included.
- If an export does not name the model, which is normal for Claude and Gemini, the model from the settings is used and the note says so.

## Current limits

- Gemini's HTML export is not supported. Choose JSON in Google Takeout.
- Google Takeout usually has no conversation ids for Gemini, so those entries are grouped into one note per day.
- Only the visible branch of a ChatGPT conversation is imported, not answers you replaced.
- Images are extracted only from ChatGPT exports. Claude and Gemini attachments are listed by name.
- The dashboard counts a conversation in the month it started, and under its main model.
- Note bodies have a fixed layout. Pro templates cover the folder, the name, the header text, tags, and properties.
- To keep imported text from being run by other plugins, `<%` becomes `< %`, and Dataview code blocks are shown as plain text.
- Choosing a folder works on desktop only. On mobile, choose files or a ZIP archive.

## Development

```bash
npm install
npm run build   # type check and bundle to main.js
npm test        # offline unit tests
npm run lint    # Obsidian's official lint rules
```

## License

[MIT](LICENSE). ZIP support uses [fflate](https://github.com/101arrowz/fflate), MIT, Copyright (c) Arjun Barrett.

PromptLedger is an independent project. It is not made or endorsed by Obsidian, OpenAI, Anthropic, or Google.
