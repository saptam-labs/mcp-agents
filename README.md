# MCP servers for AI agents

Eight small MCP servers that give an AI agent something real to do: read feeds, save drafts, fetch a page as text, query a JSON blob, run a YouTube channel, work with files without losing one, or tell you which of your own MCP configs is dead. Each one is a single file. Node 18 or newer is the only requirement: no npm, no build step, no configuration.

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
| **[MCP Doctor](servers/mcp-doctor/README.md)** | Every MCP config on the machine, each server started, and what is broken, duplicated or costing you tokens. | `node servers/mcp-doctor/doctor-mcp.mjs` |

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

### [MCP Doctor](servers/mcp-doctor/README.md)

Three tools: `doctor_scan`, `doctor_check`, `doctor_fix`. It reads the configs your clients already wrote, starts each server they name once, and says what is dead, wasteful or unsafe: a package that does not exist, a command that is not on `PATH`, a server that exits or hangs, a tool with no schema, a tool claiming `readOnlyHint` while named like a write, two servers exposing the same tool name, empty environment variables, and what a tool surface costs in tokens on every request. `doctor_fix` plans only the fixes it can prove, prints the diff, writes nothing without `apply`, and keeps a `.bak`. Exit codes `0` pass, `1` failures, `2` usage error, which is what makes it usable as a CI gate. It needs no configuration and no credentials. [Install, tools and limits](servers/mcp-doctor/README.md)

Not tested against a real Claude Desktop, Cursor, VS Code, Windsurf or Codex installation: the config paths come from each client's documentation, and the formats are covered by fixtures rather than by the clients themselves.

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
| MCP Doctor | 65 (25 protocol, 40 fixtures) |
| All seven built from the shared cores | 21 protocol-compliance checks each, 147 in total |

Client verification, stated plainly: the official MCP TypeScript SDK client connects to all seven shared-core servers, lists their tools and runs real calls, and a raw JSON-RPC client runs the protocol checks. MCP Doctor has its own protocol suite against its committed bundle, run over stdio. Claude Desktop, Codex, Cursor and Antigravity have not been clicked through on a real machine; the install guides say so where it matters. Every transcript in `docs/transcripts` is output from a real run.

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
2. `news_pull` fetches them all, drops anything it has seen before, and returns the freshest items ranked by age and weight, with `age_minutes`. One dead feed does not stop the others; it comes back in `sources_failed`.
3. `news_brief` gives the queue with no network at all, which is what a repeated run should start with.
4. `news_read` fetches one item and returns its text, and marks it read. Every claim in the draft has to come from there.
5. The agent writes the article, then `news_draft` saves it to `~/news-drafts/<date>-<slug>.txt`: a labelled header (headline, source, feed, item URL, published, drafted, tags, image, words, notes), a rule, then the body with its `##` sections. Plain text, so any phone text viewer opens it, and the item is marked drafted.
6. `news_mark` and `news_queue` keep the run honest about what was skipped, drafted or published, so the next run does not redo it.

Scoring is `weight / (1 + age_hours)^1.5`: an item six hours old at weight 1 scores about 0.06 against 1.0 for a fresh one. Items older than `max_age_hours` (default 36) never enter the queue.

What it will not do: publish, hold credentials, or run while the app is closed. Alarms do not wake a stopped app, so "unattended" means the app is open and a run starts the loop; the stored state is what makes each run cheap and resumable.

## WordPress Drafts: the last step before a person

It reads the `.txt` drafts News Studio writes and creates them on the site as **drafts**. Publishing stays with the person who owns the account, every time.

- `wp_setup` stores the site URL, username and application password on the phone, in this plugin's own storage. Prefer `app_password_file`, which reads the password from a file so it never passes through the conversation. Nothing is baked into the plugin, and without it every other tool stops and says so.
- `wp_status` reports whether the site answers and which user the credentials belong to.
- `wp_create_draft` takes a draft path: `Headline:` becomes the title, `##` sections become `h2`, `- ` lines become a list, `Tags:` are matched or created, `Notes:` never leaves the phone. If a post with that slug already exists it says so and creates nothing.
- `wp_list_drafts` shows what is already waiting on the site.
- `wp_forget` removes the stored credentials.

The limit is in the code, not only in the docs: the only status the worker ever sends is `draft`, and after creating a post it reads it back and refuses to report success unless the site says `draft`. If the site ever reports anything else, it stops and says so.

**When a create is not answered, it says so instead of asking for a retry.** Three outcomes, and the wording matters because a wrong one makes a person create the post twice:

- created and read back as a draft: success, with the edit link.
- created, but the read-back failed or timed out: `created: true, verified: false`, with the edit link and "do not create it again".
- the create request itself never answered: `created: "unknown"`, with the draft list link and an instruction to check for that slug before doing anything else. Nothing is retried automatically.

**Tested against a mock, not a real WordPress.** No PHP on the test machine, so I could not stand one up; instead I ran it against a local HTTP server implementing the documented REST endpoints (`/users/me`, `/posts` with slug and status filters, `POST /posts`, `/posts/<id>`, `/tags`), with Basic auth enforced. Every path was exercised: no credentials, setup from a password file, status, create, duplicate refusal, listing, a rejected password (401), a post that comes back as `publish` (the guard fires), a file with no headline, and a missing file. It has not been pointed at any live site.

## YouTube Studio: the channel, from the phone

The other six work on text and files. This one runs a channel, and it is the first plugin here that can spend something that does not come back.

**Connection.** A Google OAuth client that he creates once in his own Cloud project, then a device code he types on any device with a browser. Free, no card, no billing account. The click order is in `skills/setup.md`, inside the plugin, so the guide travels with the code. The client secret is downloaded as a file and read off the phone; it never passes through the chat.

**Private, in code.** `upload_video` sends `privacyStatus: private`, refuses `public` and `unlisted` with a sentence, refuses a smuggled privacy field, and no tool changes a video's privacy. After the upload it reads the video back and reports success only when YouTube says private; if the read-back fails it says the video exists and not to upload it again.

**Deletion is the only irreversible call.** It needs the video's exact current title as confirmation, takes one id per call, refuses lists and bulk flags, and returns the id and title it deleted and logs them on the phone.

**Scheduling is the one deliberate exception.** A publish time makes YouTube publish by itself, so it needs the exact title plus the word `yes-publish-at-this-time`, refuses any time in the past, and says plainly that YouTube will publish it at that minute.

**Big uploads.** The worker reads the file, opens a resumable session, and pushes 4 MB chunks inside a 140 second budget. A 40 MB Short on a slow connection therefore comes back as `uploading: true` with a byte count, and `upload_continue` asks YouTube how much arrived and carries on from there. Nothing is sent twice and he is never told to upload again.

**Quota, in the live numbers.** Uploads have their own bucket: 100 a day, 100 a minute. Search has its own 100 a day. Everything else shares 10,000 units a day, where a read is 1, an edit 50, a thumbnail 50 and a delete 50. That is roughly 100 uploads and 200 edits a day before anything runs out, which no one reaches by hand. The day resets at midnight Pacific, which is 1:30 PM India time.

**What it cannot do.** Uploading needs the whole file read into the worker as one base64 string first, and no documentation says what size the phone will take; that is the first thing to watch on install. The API also cannot tell a custom thumbnail from an automatic one, so the audit says that rather than guessing. And it will not publish for him: that was the point.

0.1.0 is its first release, and it went through the same pass as the other six before shipping.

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

The app reads plugin **repositories** only from public GitHub repositories. If this repository is private, use the ZIP route; once it is public, the repository route works and gives updates in one tap.

**Route A, ZIP (works either way):**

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

## What the AntiGem plugins are verified against

Each worker was run in Node with a stubbed `chrome` (storage, `chrome.antigem` file calls, `runtime.onMessage`), and the results are:

- **Phone Files 0.2.0**: 30 checks. Write, append, read, list and stat; an existing file is not replaced without `overwrite:true`; `..` in a path is refused; a directory passed to `read_file` is caught; 600 KB is refused for text and 200 KB for base64; unicode file names and content round-trip; a write interrupted halfway leaves a file that the next read flags as `incomplete` rather than presenting it as whole; a file truncated by something else is flagged as `mismatch`; two concurrent writes leave one whole file; a record left at `writing` after a crash is flagged.
- **Feed Reader 0.2.0**: 21 checks. RSS 2.0, RSS 1.0 (RDF) and Atom all parse; entities and CDATA are decoded; relative links resolve against the feed; duplicate items inside a feed are dropped; a 500-item feed respects the limit; malformed XML, an HTML page, HTTP 500 and a bad URL each produce a sentence; the first `check_feed` reports everything and the second reports 0 new; two checks at once do not both claim the same items; a hanging feed times out with a sentence.
- **Webpage Reader 0.2.0**: 17 checks. A normal page keeps its title and text and drops scripts; a windows-1252 page decodes correctly from the header and from a `<meta>` tag; JSON comes back as text; a PDF is refused with a sentence; 404 and 500 are sentences; a shell page that renders in the browser returns a warning instead of pretending; a 350 KB page truncates at the cap; redirects report the final URL; a hanging page times out with a sentence.
- **JSON Tools 0.2.0**: 26 checks. Nested, array, quoted, unicode and empty keys; `__proto__` and `constructor` cannot be used to reach the prototype, while a real `__proto__` key in the data is still readable; shape depth and array sampling; valid and invalid JSON with a position; a 500-level nested document does not crash; a 6 MB document is refused with a sentence.
- **News Studio 0.2.0**: 43 automated checks, all passing, against live sources and a local fixture server. Covered: empty state, live Hacker News and BBC feeds, a source that hangs past the timeout while others still return, an HTML page posing as a feed, a 404 feed, a 500-item feed, a feed with no dates, a 200 KB article truncated at the cap, a 404 article, unicode and quoted headlines, a draft-name collision, two drafts at once, two pulls at once, the item-store ceiling, and every error message checked for being a sentence rather than a stack trace.
- **WordPress Drafts 0.2.0**: 35 checks across four mock server behaviours (normal, tag creation refused, create never answered, read-back never answered). Covered: setup and status, create and read-back, duplicate refusal, two creates at once, missing and oversized draft files, a file that is not a draft, tag reuse and creation, a tag that cannot be created, listing, forget, and every error message checked for being a sentence.
- **YouTube Studio 0.1.0**: 72 checks against a mock Google (device code, token refresh, resumable upload with 308s, videos, channel, thumbnails, delete) with a stubbed `chrome` host. Covered: no client file, a client file that is not JSON, the code before approval and after it, a revoked grant that clears itself, channel overview and averages, search over the uploads playlist, upload refused for public, unlisted, an unknown value and a smuggled `privacyStatus`, a title over 100 characters, a missing file and an empty file, a small upload that completes with its privacy read back, a 12 MB upload that stops inside the budget and finishes through `upload_continue` without resending, a second upload refused while one is pending, `update_video` before and after plus its refusal of privacy and publish-time arguments, a thumbnail set, scheduling refused for a wrong word, a missing time zone, a past time, a wrong title and a public video, deletion refused for a comma, an array and a bulk flag and for a wrong title, a real deletion that is logged, the audit's findings and fixes, an upload that cannot be verified reported as existing rather than failed, a Google 500 turned into a sentence, and every error message checked for being a sentence.

**Not yet run inside AntiGem.** Nobody has installed these on a phone yet, so the first install is the real test. `chrome.antigem` file calls in particular are stubbed in the tests: they follow the documented contract, but only the app can prove them.

### What only the app can prove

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
