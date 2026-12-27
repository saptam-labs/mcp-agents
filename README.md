# MCP servers for AI agents

Eight small MCP servers that give an AI agent something real to do: read feeds, save drafts, fetch a page as text, query a JSON blob, run a YouTube channel, or work with files without losing one. Each one is a single file. Node 18 or newer is the only requirement: no npm, no build step, no configuration.

They run on a laptop, a server or a phone, and in any MCP client: Claude Desktop, Codex, Cursor, AntiGem, Antigravity, or anything else that can start a stdio MCP server.

## The servers

| Server | What it does | Install |
| --- | --- | --- |
| **[News Studio](servers/news-studio/README.md)** | A whole news loop: pull feeds, rank what is fresh, read one item, save a finished draft as a text file, and keep the queue so a run resumes. | `node servers/news-studio/news-mcp.mjs` |
| **[YouTube Studio](servers/youtube-studio/README.md)** | A YouTube channel: overview, search, private uploads with metadata and thumbnail, edits, scheduling, one-at-a-time deletion, and an audit that returns concrete fixes. | `node servers/youtube-studio/youtube-mcp.mjs` |
| **[Webpage Reader](servers/webpage-reader/README.md)** | A URL as clean readable text with its title, decoded in the page's own character set. | `node servers/webpage-reader/webpage-mcp.mjs` |
| **[JSON Tools](servers/json-tools/README.md)** | One value out of a large JSON document, its shape, or whether it is valid and where it breaks. | `node servers/json-tools/json-mcp.mjs` |
| **[Feed Reader](servers/feed-reader/README.md)** | RSS, RDF and Atom as items, plus a check that returns only what is new since last time. | `node servers/feed-reader/feed-mcp.mjs` |
| **[WordPress Drafts](servers/wp-drafts/README.md)** | A plain-text draft file becomes a draft on your WordPress site, read back to confirm it is still a draft. | `node servers/wp-drafts/wp-mcp.mjs` |
| **[Phone Files](servers/phone-files/README.md)** | Files with a guard: never replaces an existing file unless told to, and flags a write that did not finish. | `node servers/phone-files/files-mcp.mjs` |
| **[MCP Doctor](servers/mcp-doctor/README.md)** | Finds the MCP configs on a machine, starts each server once, and reports what is dead, wasteful or unsafe: missing packages, servers that never answer, tools with no schema, a read-only hint on a delete tool, duplicate tool names, and the token cost of a tool surface. | `node servers/mcp-doctor/doctor-mcp.mjs` |

Two need a setting to work: WordPress Drafts needs your site and an application password, and YouTube Studio needs a one-time Google authorisation. The other five need nothing at all.

## Try one in a minute

You do not need an agent to see it work. Clone, then start a server:

```sh
git clone https://github.com/saptam-labs/antigem-plugins
node antigem-plugins/servers/news-studio/news-mcp.mjs
```

It prints nothing and waits: it is a server, and it is listening on stdin. Press Ctrl+C to stop it. To see it answer, send it a request:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node antigem-plugins/servers/news-studio/news-mcp.mjs
```

Every tool comes back with its schema. That is what an agent sees, too.

![A real News Studio session](docs/images/news-studio-session.png)

*A real session, not a mock-up: the official MCP TypeScript SDK client, a real feed, and the actual replies. Every server has one in [docs/transcripts](docs/transcripts).*

## Install it in your agent

Each guide is written for someone who has never edited a JSON file: where the file lives, what to paste, and how to check it worked.

| Agent | Guide |
| --- | --- |
| Claude Desktop | [docs/install-claude-desktop.md](docs/install-claude-desktop.md) |
| Codex | [docs/install-codex.md](docs/install-codex.md) |
| Cursor | [docs/install-cursor.md](docs/install-cursor.md) |
| AntiGem (Android) | [docs/install-antigem.md](docs/install-antigem.md) |
| Antigravity | [docs/install-antigravity.md](docs/install-antigravity.md) |
| Any other MCP client | [docs/install-any-mcp-client.md](docs/install-any-mcp-client.md) |

The short version, for a client that takes JSON:

```json
{
  "mcpServers": {
    "news-studio": { "command": "node", "args": ["/absolute/path/to/news-mcp.mjs"] }
  }
}
```

## What each one gives an agent

### [News Studio](servers/news-studio/README.md)

Seven tools around one workflow: sources, pull, brief, read, draft, queue, mark. Scoring is `weight / (1 + age_hours)^1.5`, so a fresh item beats a stale one by a wide margin, and items older than 36 hours never enter the queue. Drafts are plain text with a labelled header, written inside its state directory. It publishes nothing and holds no credentials. [Install, tools and limits](servers/news-studio/README.md) · [a real session](docs/transcripts/news-studio.txt)

### [YouTube Studio](servers/youtube-studio/README.md)

Sixteen tools around one channel, on the documented YouTube Data API rather than the Studio page. Uploads are private in code and read back to confirm it, deletion needs the video's exact current title and one id per call, and scheduling a publish time is the only thing that can lead to a video going public, behind two confirmations. Big files resume rather than restart. This is the one server that needs a Google Cloud project of your own, and only for this capability. [Install, Google setup and limits](servers/youtube-studio/README.md) · [a real session](docs/transcripts/youtube-studio.txt)

### [Webpage Reader](servers/webpage-reader/README.md)

One tool, `fetch_page_text`: a URL in, the readable text, title, status and charset out. Scripts and styles are dropped, a PDF or an image is refused with a sentence rather than returned as garbage, and a page that builds itself in the browser comes back with a warning instead of an empty string. No state, no configuration. [Install, tools and limits](servers/webpage-reader/README.md) · [a real session](docs/transcripts/webpage-reader.txt)

### [JSON Tools](servers/json-tools/README.md)

Three tools: `json_query`, `json_shape`, `json_validate`. Built for context economy, so an agent reads one field or the shape of a 200 KB response instead of pouring it into the conversation. `__proto__` and `constructor` cannot be used to reach the prototype, and a parse error reports where the document breaks even when the engine does not. No files, no network, no storage. [Install, tools and limits](servers/json-tools/README.md) · [a real session](docs/transcripts/json-tools.txt)

### [Feed Reader](servers/feed-reader/README.md)

Three tools: `fetch_feed`, `check_feed`, `list_feeds`. `check_feed` remembers what it has already reported, so a repeated run says what is genuinely new instead of the same twenty items. RSS 2.0, RSS 1.0 (RDF) and Atom all parse, relative links resolve against the feed, duplicates inside one feed are dropped, and a feed that hangs stops at 15 seconds. Read-only, no credentials. [Install, tools and limits](servers/feed-reader/README.md) · [a real session](docs/transcripts/feed-reader.txt)

### [WordPress Drafts](servers/wp-drafts/README.md)

Five tools: `wp_setup`, `wp_status`, `wp_create_draft`, `wp_list_drafts`, `wp_forget`. The only status it ever sends is `draft`, it reads every created post back before reporting success, and an unanswered create is reported as unknown with the draft list link rather than inviting a second post. It is the one server that needs a setting to work: your site and an application password, stored as a file path so the password itself stays in your file. [Install, setup and limits](servers/wp-drafts/README.md) · [a real session](docs/transcripts/wp-drafts.txt)

### [Phone Files](servers/phone-files/README.md)

Four tools: `list_files`, `read_file`, `write_file`, `file_info`. The value is the two rules: a write never replaces an existing file unless it is told to, and every write records its intent and its completion, so a read can tell a finished file from one whose write was interrupted (`ok`, `incomplete`, `mismatch`, `unrecorded`). Every path must sit inside the `--root` folders, and `..` is refused. On a phone this is what gives an agent hands on the terminal home and `/sdcard`; on a laptop it is the same tools over your own folders. [Install, rules and limits](servers/phone-files/README.md) · [a real session](docs/transcripts/phone-files.txt)

## How the repository is built

The logic lives once per capability in `packages/<name>-core/`, with no host APIs in it. `node build.mjs` writes each single-file server from its core, and `node build.mjs --check` fails if a committed server file is out of date, so a server and its core cannot drift apart. The AntiGem packages below are built from the same cores, so a safety rule cannot exist in one route and not the other.

## What is verified

Every server is run as a real child process over stdio by its own test suite, and by a protocol-compliance suite that checks the handshake, `server/discover`, version negotiation, tool schemas, result shapes and error codes against the current specification.

| Server | Checks |
| --- | --- |
| News Studio | 33 |
| Webpage Reader | 27 (shared with JSON Tools) |
| JSON Tools | 27 (shared with Webpage Reader) |
| Feed Reader | 22 |
| WordPress Drafts | 34 |
| YouTube Studio | 35 |
| Phone Files | 24 |
| MCP Doctor | 25 protocol + 40 fixture |
| All eight | 25 protocol-compliance checks for MCP Doctor, 21 for the rest, 172 in total |

Client verification, stated plainly: the official MCP TypeScript SDK client connects to all seven, lists their tools and runs real calls, and a raw JSON-RPC client runs the protocol checks. Claude Desktop, Codex, Cursor and Antigravity have not been clicked through on a real machine; the install guides say so where it matters. Every transcript in `docs/transcripts` is output from a real run.

## The AntiGem plugins

| Plugin | What it gives the agent | Why it earns a place |
| --- | --- | --- |
| **News Studio** (0.2.0) | `news_sources`, `news_pull`, `news_brief`, `news_read`, `news_draft`, `news_queue`, `news_mark` | The first studio, not a single tool: it owns the whole news loop from feed to finished draft file. Freshness-ranked, resumable, and it needs no publishing rights. |
| **WordPress Drafts** (0.2.0) | `wp_setup`, `wp_status`, `wp_create_draft`, `wp_list_drafts`, `wp_forget` | The last step before a person: a News Studio draft becomes a WordPress draft through the REST API. Drafts only, by design and by code. |
| **Phone Files** (0.2.0) | `list_files`, `read_file`, `write_file`, `file_info` over the terminal home, `~/` and `/sdcard` | The server's hands on disk. Notes, plans, logs and generated output survive a chat ending or the app restarting. Without it, every result lives only in the conversation. |
| **Feed Reader** (0.2.0) | `fetch_feed`, `check_feed`, `list_feeds` for RSS and Atom | Watching sources without re-reading them. `check_feed` remembers what it has already reported, so a repeat call says what is genuinely new, which is what a news workflow needs. |
| **Webpage Reader** (0.2.0) | `fetch_page_text` for any http(s) URL | Turns a link into clean text with the title and status. Cheaper than opening the browser and far cheaper than pasting a page into the chat. |
| **JSON Tools** (0.2.0) | `json_query`, `json_shape`, `json_validate` | Context economy. Ask for one field or the shape of a 200 KB response instead of pouring it into the conversation. |
| **YouTube Studio** (0.1.0) | 16 tools: connect, `channel_overview`, `list_videos`, `get_video`, `upload_video`, `upload_continue`, `upload_status`, `update_video`, `set_thumbnail`, `schedule_publish`, `delete_video`, `audit_channel` | The channel itself, on the documented API instead of the Studio page. Uploads are private in code, deletion needs the video's exact title, and the audit returns one fix per line. |

Each plugin also ships a **skill**: a Markdown guide the agent reads only when it needs it, so it knows the limits without being told every time.

## News Studio: the first studio

The four primitives below are a base layer. News Studio is what a studio looks like on top of them: one plugin that owns a workflow rather than one tool call.

The loop, and every step keeps state on the phone:

1. `news_sources` sets up the feeds, each with a weight.
These are documented behaviours that the worker relies on and that a Node stub cannot confirm:

- that AntiGem's manifest parser accepts this package as written (the contract here is my reading of the SDK pages, checked field by field by a validator, not the app's own loader);
- that `chrome.antigem.writeFile` creates the `~/news-drafts` directory when it is missing;
- that `chrome.storage.local` keeps news-studio's queue and phone-files' write records across a reload, and how it behaves at its quota (the two plugins use separate keys and do not collide);
- that `chrome.antigem.writeFile` leaves a half-written file on disk when it is interrupted instead of removing it. The integrity record exists for exactly that case; if the app cleans up after itself, the warning simply never appears;
- that the MCP bridge delivers `{type:"mcp_tool_call", tool, args}` and returns the reply exactly as documented, inside the 180 second deadline;
- that the fetch available to a worker resolves the way Node's does for these feeds and pages (it is the Node host's fetch, without browser cookies).
- that `chrome.antigem.readFile` returns a 40 MB video as one base64 string without exhausting the worker, which is the one thing YouTube Studio cannot work around;
- that a resumable upload session stays valid between two tool calls, which is what makes `upload_continue` work rather than restart;
- that `chrome.storage.local` keeps the OAuth refresh token and the half-finished upload across a reload or an app restart;
- that Google's consent screen behaves as the setup guide describes for an unverified personal app, including the Advanced link.

If any of those differs, the fix is in the worker and ships as a new version.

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
servers/                      the MCP servers, one file each
  news-studio/news-mcp.mjs
  youtube-studio/youtube-mcp.mjs
  webpage-reader/webpage-mcp.mjs
  json-tools/json-mcp.mjs
  feed-reader/feed-mcp.mjs
  wp-drafts/wp-mcp.mjs
  phone-files/files-mcp.mjs
  _shared/                    the stdio transport and the Node host pieces, injected at build
packages/                     the logic, one core per capability, no host APIs
  news-core/ webpage-core/ json-core/ feed-core/ wp-core/ youtube-core/ files-core/
docs/
  install-*.md                one install guide per agent
  transcripts/                real sessions, one per server
  images/                     those sessions as pictures
news-studio/ wp-drafts/ phone-files/   the AntiGem plugin packages
feed-reader/ webpage-reader/ json-tools/ youtube-studio/
antigem-plugins.json          the plugin index the app reads
build.mjs                     writes each single-file server from its core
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

## Licence

MIT. See [LICENSE](LICENSE). Use it, change it, ship it; keep the copyright line.
