# MCP servers for AI agents

Nine small MCP servers that give an AI agent something real to do: read feeds, save drafts, fetch a page as text, query a JSON blob, run a YouTube channel, work with files without losing one, tell you which of your own MCP configs is dead, or turn any MCP server into a command line tool and a skill. Each one is a single file. Node 18 or newer is the only requirement: no npm, no build step, no configuration.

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
| **[mcp2cli](servers/mcp2cli/README.md)** | Reads an MCP server's tool list and writes a command line tool with one subcommand per tool, plus a SKILL.md for a client that only understands skills. | `node servers/mcp2cli/mcp2cli.mjs --inspect` |

Two need a setting to work: WordPress Drafts needs your site and an application password, and YouTube Studio needs a one-time Google authorisation. The other five need nothing at all.

## Try one in a minute

You do not need an agent to see it work. Clone, then start a server:

```sh
git clone https://github.com/saptam-labs/mcp-agents
node mcp-agents/servers/news-studio/news-mcp.mjs
```

It prints nothing and waits: it is a server, and it is listening on stdin. Press Ctrl+C to stop it. To see it answer, send it a request:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp-agents/servers/news-studio/news-mcp.mjs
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

### [mcp2cli](servers/mcp2cli/README.md)

Two tools: `cli_inspect`, `cli_generate`. It reads a server from a client config (or a command you give it), asks it for its tool list once, and writes two files: a standalone command line tool with one subcommand per MCP tool, JSON in and JSON out, and a `SKILL.md` describing the same tools for a client that reads files. A tool that is marked destructive, or named like a write, is refused by the generated tool unless `--yes` is passed. Nothing is wrapped or re-implemented: the generated tool starts the same server and makes one call. It refuses to overwrite files without `--force`, and it says plainly that a remote HTTP server cannot become a CLI. [Install, tools and limits](servers/mcp2cli/README.md) · [a real session](docs/transcripts/mcp2cli.txt)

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
| mcp2cli | 85 (37 protocol, 48 against a real fixture server) |
| All seven built from the shared cores | 21 protocol-compliance checks each, 147 in total |

Client verification, stated plainly: the official MCP TypeScript SDK client connects to all seven shared-core servers, lists their tools and runs real calls, and a raw JSON-RPC client runs the protocol checks. MCP Doctor has its own protocol suite against its committed bundle, run over stdio, and so does mcp2cli, which the SDK client also connects to and calls. Claude Desktop, Codex, Cursor and Antigravity have not been clicked through on a real machine; the install guides say so where it matters. Every transcript in `docs/transcripts` is output from a real run.

## The AntiGem plugin packages

The same capabilities also ship as AntiGem plugin packages, for that app's own extension system. AntiGem is one client among the others above, not the target: the servers are the product, and the packages are a second way to reach the same code.

- `news-studio/`, `wp-drafts/`, `phone-files/`, `feed-reader/`, `webpage-reader/`, `json-tools/`, `youtube-studio/` hold the packages, one folder each
- `antigem-plugins.json` is the index the app reads
- `INSTALL.txt` is the phone install, step by step
- [docs/antigem-plugins.md](docs/antigem-plugins.md) has the detail: what a plugin is in that model, how to connect one, what is verified, and the limits the app enforces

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
  mcp-doctor/doctor-mcp.mjs
  mcp2cli/mcp2cli.mjs
  _shared/                    the stdio transport and the Node host pieces, injected at build
packages/                     the logic, one core per capability, no host APIs
  news-core/ webpage-core/ json-core/ feed-core/ wp-core/ youtube-core/ files-core/ doctor-core/ cli-core/
docs/
  install-*.md                one install guide per agent
  antigem-plugins.md          the plugin packages, in detail
  transcripts/                real sessions, one per server
  images/                     those sessions as pictures
news-studio/ wp-drafts/ phone-files/   the AntiGem plugin packages
feed-reader/ webpage-reader/ json-tools/ youtube-studio/
antigem-plugins.json          the plugin index the app reads
build.mjs                     writes each single-file server from its core
```

## Licence

MIT. See [LICENSE](LICENSE). Use it, change it, ship it; keep the copyright line.
