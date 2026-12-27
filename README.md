# AntiGem plugins

A small, private plugin repository for [AntiGem](https://antigem.github.io/docs/), the Android IDE that runs coding agents with its own plugin SDK.

One plugin so far: **Webpage Reader**, which gives an agent a `fetch_page_text` tool so it can read a link as plain text without opening AntiGem's browser.

Everything here follows the SDK as documented for AntiGem 2.0.4-beta.2. The repository is private, so read the install section before you try to add it from the app.

## What a plugin is, in AntiGem's model

A plugin is a folder (or a ZIP of one) that AntiGem runs in its own JavaScript host on the phone. It is also an MCP server: each installed plugin gets its own endpoint at `http://127.0.0.1:8867/mcp?extension=<id>`, and the app's **Custom Plugin MCP** preset connects an agent to one plugin.

```
Agent ──MCP──► Custom Plugin MCP ──► plugin's worker (plugin host) ──► network, storage, tabs
```

A plugin needs:

- `manifest.json` at the top of the folder, with `manifest_version: 3`, a stable `id`, a non-empty `name`, a `version`, and either `mcp_tools` (a non-empty array of `{name, description, inputSchema}`) or a `skills/*.md` guide. Skills-only plugins need no worker.
- `background.service_worker` pointing at the worker file, when the plugin has tools. Add `"type": "module"` to that object if the worker uses ES module imports.
- Anything else it uses: `icon.svg`, `skills/`, relative JS files.

The worker receives `{type: "mcp_tool_call", tool, args}` through `chrome.runtime.onMessage` and replies through `sendResponse` (return `true` to keep the channel open for an async reply). It has `chrome`, `fetch`, timers and `chrome.storage`, and no DOM: no `document`, no `window`, no `localStorage`, no `require`. Validate arguments inside the worker, because the host does not check them against `inputSchema`. The per-call deadline is 180 seconds.

## Install it

The app reads plugin repositories only from **public** GitHub repositories. This one is private, so use one of these two routes:

**Route A, ZIP (works today, private repo):**

1. Download the `webpage-reader` folder, or the whole repository.
2. Zip the **contents of `webpage-reader/`** so that `manifest.json` is at the top of the ZIP (a ZIP with one enclosing folder is also accepted).
3. In AntiGem: **☰ → Settings → Custom AntiGem Plugins → Install ZIP**, pick the file, choose a folder name (`webpage-reader`).
4. The plugin starts immediately. No app restart.

**Route B, as a repository (after the repository is made public):**

1. Make this repository public.
2. In AntiGem: **Settings → Custom AntiGem Plugins → Repositories → Add repository**, enter `saptam-labs/antigem-plugins`.
3. Install **Webpage Reader** from the list. Updates then arrive from the repository, and the plugin card tells you when a newer version exists.

## Connect it to an agent

1. Open the agent's MCP servers page and tap **Custom Plugin MCP**.
2. Pick **Webpage Reader**. The address, the plugin id and the device header are filled in.
3. Save, then start a **new chat**. The agent now has `fetch_page_text`.

## What the tool does

`fetch_page_text({url, max_chars?})` fetches the page, strips scripts, styles and markup, and returns JSON:

| Field | Meaning |
| --- | --- |
| `url` | Final URL after redirects |
| `status`, `ok` | HTTP status and whether it was 2xx |
| `content_type` | The response content type |
| `title` | The page's `<title>` |
| `chars` | Text length before truncation |
| `truncated` | Whether the text was cut at `max_chars` |
| `text` | The readable text, default 20000 characters, maximum 60000 |

It does not run JavaScript, so pages that render entirely client-side come back nearly empty, and it does not carry browser cookies, so logged-in pages return their logged-out version. The plugin also ships a skill guide (`skills/webpage-reader.md`) telling the agent exactly that, so it knows when to switch to the browser tools.

## What is verified, and what is not

- The worker's logic is tested in Node with a stubbed `chrome.runtime`: a real fetch of `https://example.com` returns status 200, title "Example Domain" and 171 characters of text; a bad URL, an unknown tool and an unreachable host each return `isError: true` with a readable message.
- Both JSON files are valid and match the documented manifest and index fields.
- **Not yet run inside AntiGem.** Nobody has installed this on a phone yet, so treat the first install as the real test. If it does not appear, the troubleshooting list below is the place to start.

## Troubleshooting

**The agent does not have the tool**

1. The plugin is enabled in **Settings → Custom AntiGem Plugins**.
2. It is added to that agent under **MCP servers → Custom Plugin MCP**.
3. Start a new chat; existing chats do not pick up a new server.

**"Enable or install a plugin in Settings → Custom AntiGem Plugins first."** No plugin is installed and enabled, so Custom Plugin MCP has nothing to attach to.

**"A plugin already uses this folder name."** Pick a different folder name, or update the existing plugin instead.

**"This repository lists no plugins."** The repository has no `antigem-plugins.json` and no top-level folder with a `manifest.json`, or the branch in the address is wrong.

**A tool call fails or does nothing.** Tap **Reload** on the plugin card and try again. If the page needs a login, the fetch will not have it; open the page in AntiGem's browser instead.

## Layout

```
antigem-plugins.json          index: name, plugins[{path,id,name,version,description,icon}]
webpage-reader/
  manifest.json               id, name, version, icon, background.service_worker, mcp_tools
  worker.js                   receives mcp_tool_call, replies with an MCP content result
  icon.svg
  skills/webpage-reader.md    the guide the agent reads when it needs it
```

## Add another plugin

1. Make a folder with its own `manifest.json` (new `id`), plus `worker.js`, `skills/` or both.
2. Add an entry to `antigem-plugins.json` with the same `path`, `id` and `version`.
3. Commit. If the repository is public and someone has added it in the app, their card shows the update on the next check.

Keep the `version` in the manifest and in `antigem-plugins.json` identical, and raise both on every release. The app compares the installed manifest version against the index, so a mismatch shows an update that never goes away.

## Limits the app enforces

- Public repositories only, for the Repositories tab.
- Per plugin: 5000 files, 32 MiB per file, 128 MiB total.
- Plugins run real code on the device. Only install ones you have read.
