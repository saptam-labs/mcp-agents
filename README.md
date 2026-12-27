# AntiGem plugins

Plugins for [AntiGem](https://antigem.github.io/docs/), the Android IDE that runs coding agents on the phone. These are built for a phone that acts as a small agent server: they give the agents file access, feed reading, clean page text and cheap JSON handling, so work can happen on the phone without a laptop in the loop.

Everything follows the SDK as documented for AntiGem 2.0.4-beta.2. The repository is private, so read **Install** before you try to add it from the app.

## The plugins

| Plugin | What it gives the agent | Why it earns a place |
| --- | --- | --- |
| **Phone Files** | `list_files`, `read_file`, `write_file`, `file_info` over the terminal home, `~/` and `/sdcard` | The server's hands on disk. Notes, plans, logs and generated output survive a chat ending or the app restarting. Without it, every result lives only in the conversation. |
| **Feed Reader** | `fetch_feed`, `check_feed`, `list_feeds` for RSS and Atom | Watching sources without re-reading them. `check_feed` remembers what it has already reported, so a repeat call says what is genuinely new, which is what a news workflow needs. |
| **Webpage Reader** | `fetch_page_text` for any http(s) URL | Turns a link into clean text with the title and status. Cheaper than opening the browser and far cheaper than pasting a page into the chat. |
| **JSON Tools** | `json_query`, `json_shape`, `json_validate` | Context economy. Ask for one field or the shape of a 200 KB response instead of pouring it into the conversation. |

Each plugin also ships a **skill**: a Markdown guide the agent reads only when it needs it, so it knows the limits without being told every time.

## What a plugin is, in AntiGem's model

A plugin is a folder (or a ZIP of one) that AntiGem runs in its own JavaScript host on the phone. It is also an MCP server: each installed plugin gets its own endpoint at `http://127.0.0.1:8867/mcp?extension=<id>`, and the app's **Custom Plugin MCP** preset connects one agent to one plugin.

```
Agent ──MCP──► Custom Plugin MCP ──► plugin's worker (plugin host) ──► files, network, storage
```

A plugin needs:

- `manifest.json` at the top of the folder: `manifest_version: 3`, a stable `id`, a non-empty `name`, a `version`, and either `mcp_tools` (a non-empty array of `{name, description, inputSchema}`) or a `skills/*.md` guide.
- `background.service_worker` pointing at the worker file when it has tools. Add `"type": "module"` if the worker uses ES imports.
- Only the permissions it really uses: `storage`, `antigemFiles`, and so on.

The worker receives `{type: "mcp_tool_call", tool, args}` through `chrome.runtime.onMessage` and replies through `sendResponse` (return `true` to keep the channel open for an async reply). It has `chrome`, `fetch`, timers and `chrome.storage`, and no DOM: no `document`, no `window`, no `localStorage`, no `require`. Validate arguments inside the worker, because the host does not check them against `inputSchema`. The per-call deadline is 180 seconds.

## Install, on the phone

The app reads plugin **repositories** only from public GitHub repositories. This one is private, so use the ZIP route, or make the repository public and use the repository route.

**Route A, ZIP (works today with the private repository):**

1. Get the ZIP for the plugin you want: each plugin folder zips separately, with `manifest.json` at the top of the ZIP.
2. In AntiGem: **☰ → Settings → Custom AntiGem Plugins → Install ZIP**.
3. Pick the ZIP, choose a folder name (use the plugin's id: `phone-files`, `feed-reader`, `webpage-reader`, `json-tools`).
4. The plugin starts immediately. No app restart.

**Route B, as a repository (after the repository is public):**

1. Make this repository public.
2. In AntiGem: **Settings → Custom AntiGem Plugins → Repositories → Add repository**, enter `saptam-labs/antigem-plugins`.
3. Install the plugins you want from the list. Updates then arrive from the repository.

## Connect a plugin to an agent

1. Open the agent's **MCP servers** page and tap **Custom Plugin MCP**.
2. Pick the plugin by name. The address, the plugin id and the device header are filled in for you.
3. Save, then start a **new chat**. Existing chats do not pick up a new server.

Repeat for each plugin: one MCP server entry per plugin.

## What is verified, and what is not

Each worker was run in Node with a stubbed `chrome` (storage, `chrome.antigem` file calls, `runtime.onMessage`), and the results are:

- **Phone Files**: write, append, read, list and stat all work; a 600 KB file is refused with a clear message; a path outside the allowed roots is refused; an unknown tool returns an error.
- **Feed Reader**: a real fetch of a live RSS feed returns the feed title, format and items; the first `check_feed` reports everything, the second reports 0 new; `list_feeds` records the check; a page that is not a feed returns a clear error.
- **Webpage Reader**: a real fetch of example.com returns status 200, title "Example Domain" and 171 characters; bad URL, unknown tool and unreachable host return clean errors.
- **JSON Tools**: query by dot and bracket path, out-of-range index, shape, and valid and invalid JSON all behave as described.

**Not yet run inside AntiGem.** Nobody has installed these on a phone yet, so the first install is the real test. `chrome.antigem` file calls in particular are stubbed in the tests: they follow the documented contract, but only the app can prove them.

## Troubleshooting

**The agent does not have the tool**

1. The plugin is enabled in **Settings → Custom AntiGem Plugins**.
2. It is added to that agent under **MCP servers → Custom Plugin MCP**.
3. Start a new chat.

**"Enable or install a plugin in Settings → Custom AntiGem Plugins first."** No plugin is installed and enabled, so Custom Plugin MCP has nothing to attach to.

**"A plugin already uses this folder name."** Choose another folder name, or update the existing plugin instead.

**"This repository lists no plugins."** The repository has no `antigem-plugins.json` and no top-level folder with a `manifest.json`, or the branch in the address is wrong.

**Phone Files says a path is outside the allowed roots.** Paths must be inside the terminal home, `~/` or `/sdcard`. The app enforces that; the plugin cannot widen it.

**A tool call fails or does nothing.** Tap **Reload** on the plugin card and try again. For a page that needs a login, the fetch will not have it: open the page in AntiGem's browser instead.

## Layout

```
antigem-plugins.json          index: name, plugins[{path,id,name,version,description}]
phone-files/
  manifest.json               id, name, version, permissions: antigemFiles, mcp_tools
  worker.js
  skills/phone-files.md
feed-reader/                  same shape, permissions: storage
webpage-reader/               same shape, no permissions
json-tools/                   same shape, no permissions
```

## Add another plugin

1. Make a folder with its own `manifest.json` (new `id`), plus `worker.js`, `skills/` or both.
2. Add an entry to `antigem-plugins.json` with the same `path`, `id` and `version`.
3. Commit, and raise the version in both places on every release.

Keep the `version` in the manifest and in `antigem-plugins.json` identical. The app compares the installed manifest version against the index, so a mismatch shows an update that never goes away.

## Limits the app enforces

- Public repositories only, for the Repositories tab.
- Per plugin: 5000 files, 32 MiB per file, 128 MiB total.
- Plugins run real code on the device. Only install ones you have read.
