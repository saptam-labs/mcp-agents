# MCP servers for AI agents

Six small MCP servers that give an AI agent something real to do: read feeds, save drafts, query a JSON blob, run a YouTube channel, or boot every server in your own MCP configs and report which ones are dead, wasteful or dishonest. Each server ships as one self-contained file an agent can start. Node 18 or newer is the only requirement: no npm install, nothing to build on your side, no configuration.

They run on a laptop, a server or a phone, and in any MCP client: Antigravity, Claude Desktop, Codex, Cursor, AntiGem, or anything else that can start a stdio MCP server. Antigravity is documented first because it is the one in use here; nothing in the repository depends on it.

## Install in one line

```sh
npx -y github:saptam-labs/mcp-agents news-studio
```

No clone, no absolute path, no npm account: npm fetches this repository itself and starts the server you name. Swap `news-studio` for `youtube-studio`, `json-tools`, `feed-reader`, `wp-drafts` or `mcp-bootaudit`.

Run that in a terminal and it prints nothing and waits. That is the server listening on stdin, not a failure. To watch it answer, send it one request:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx -y github:saptam-labs/mcp-agents news-studio
```

It comes back with every tool the server offers and the schema for each, which is exactly what an agent sees when it connects.

**The rule for every repository we publish: it installs in one paste. If it cannot, it is not finished.**

The guides below show how to put that line into each agent, and cover the skills, which are folders rather than commands. Cloning and running the files directly still works and is documented in each guide, for anyone who wants the files on their own disk.

## What it needs

Node 18 or newer, a network for the first fetch, and **a machine you control**. It does not run inside a cloud or remote agent session, which has no way to start a local process: that is a limit of those sessions, not of these servers, and the Antigravity guide says so in full.

On Android, install Node in your terminal first (`pkg install nodejs` in Termux or AntiGem's terminal), then use the same line.

## The servers

| Server | What it does | Install |
| --- | --- | --- |
| **[News Studio](servers/news-studio/README.md)** | A whole news loop: pull feeds, rank what is fresh, read one item, save a finished draft as a text file, and keep the queue so a run resumes. | `npx -y github:saptam-labs/mcp-agents news-studio` |
| **[YouTube Studio](servers/youtube-studio/README.md)** | A YouTube channel: overview, search, private uploads with metadata and thumbnail, edits, scheduling, one-at-a-time deletion, and an audit that returns concrete fixes. | `npx -y github:saptam-labs/mcp-agents youtube-studio` |
| **[JSON Tools](servers/json-tools/README.md)** | One value out of a large JSON document, its shape, or whether it is valid and where it breaks. | `npx -y github:saptam-labs/mcp-agents json-tools` |
| **[Feed Reader](servers/feed-reader/README.md)** | RSS, RDF and Atom as items, plus a check that returns only what is new since last time. | `npx -y github:saptam-labs/mcp-agents feed-reader` |
| **[WordPress Drafts](servers/wp-drafts/README.md)** | A plain-text draft file becomes a draft on your WordPress site, read back to confirm it is still a draft. | `npx -y github:saptam-labs/mcp-agents wp-drafts` |
| **[mcp-bootaudit](servers/mcp-bootaudit/README.md)** | Boots every MCP server in your configs, once each, and reports which ones are dead, wasteful or dishonest about what they do. | `npx -y github:saptam-labs/mcp-agents mcp-bootaudit` |

Two need a setting to work: WordPress Drafts needs your site and an application password, and YouTube Studio needs a one-time Google authorisation. The other four need nothing at all.

## Or keep the files

Every server ships as one self-contained file with no dependencies, so a clone still works and is the better route when there is no network at start-up. You do not need an agent to see it work:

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
| Antigravity | [docs/install-antigravity.md](docs/install-antigravity.md) |
| Claude Desktop | [docs/install-claude-desktop.md](docs/install-claude-desktop.md) |
| Codex | [docs/install-codex.md](docs/install-codex.md) |
| Kimi Code CLI | [docs/install-kimi-code.md](docs/install-kimi-code.md) |
| Cursor | [docs/install-cursor.md](docs/install-cursor.md) |
| AntiGem (Android) | [docs/install-antigem.md](docs/install-antigem.md) |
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

### [JSON Tools](servers/json-tools/README.md)

Three tools: `json_query`, `json_shape`, `json_validate`. Built for context economy, so an agent reads one field or the shape of a 200 KB response instead of pouring it into the conversation. `__proto__` and `constructor` cannot be used to reach the prototype, and a parse error reports where the document breaks even when the engine does not. No files, no network, no storage. [Install, tools and limits](servers/json-tools/README.md) · [a real session](docs/transcripts/json-tools.txt)

### [Feed Reader](servers/feed-reader/README.md)

Three tools: `fetch_feed`, `check_feed`, `list_feeds`. `check_feed` remembers what it has already reported, so a repeated run says what is genuinely new instead of the same twenty items. RSS 2.0, RSS 1.0 (RDF) and Atom all parse, relative links resolve against the feed, duplicates inside one feed are dropped, and a feed that hangs stops at 15 seconds. Read-only, no credentials. [Install, tools and limits](servers/feed-reader/README.md) · [a real session](docs/transcripts/feed-reader.txt)

### [WordPress Drafts](servers/wp-drafts/README.md)

Five tools: `wp_setup`, `wp_status`, `wp_create_draft`, `wp_list_drafts`, `wp_forget`. The only status it ever sends is `draft`, it reads every created post back before reporting success, and an unanswered create is reported as unknown with the draft list link rather than inviting a second post. It is the one server that needs a setting to work: your site and an application password, stored as a file path so the password itself stays in your file. [Install, setup and limits](servers/wp-drafts/README.md) · [a real session](docs/transcripts/wp-drafts.txt)

### [mcp-bootaudit](servers/mcp-bootaudit/README.md)

Three tools: `bootaudit_scan`, `bootaudit_check`, `bootaudit_fix`. It reads the configs your clients already wrote, starts each server they name once, and says what is dead, wasteful or unsafe: a package that does not exist, a command that is not on `PATH`, a server that exits or hangs, a tool with no schema, a tool claiming `readOnlyHint` while named like a write, two servers exposing the same tool name, empty environment variables, and what a tool surface costs in tokens on every request. `bootaudit_fix` plans only the fixes it can prove, prints the diff, writes nothing without `apply`, and keeps a `.bak`. Exit codes `0` pass, `1` failures, `2` usage error, which is what makes it usable as a CI gate. The old `doctor_*` tool names still work as aliases. [Install, tools and limits](servers/mcp-bootaudit/README.md)

Not tested against a real Claude Desktop, Cursor, VS Code, Windsurf or Codex installation: the config paths come from each client's documentation, and the formats are covered by fixtures rather than by the clients themselves.

## Skills for the servers

Three skills turn the servers into a workflow, in the open Agent Skills format: a folder with a `SKILL.md`, nothing agent-specific in it.

| Skill | What it does | Servers |
| --- | --- | --- |
| [article-pipeline](skills/article-pipeline/SKILL.md) | A fresh same-day story, checked, written to a fixed set of editorial rules, saved as a WordPress draft | news-studio, wp-drafts |
| [exam-material](skills/exam-material/SKILL.md) | Exam prep to a teacher's standard: syllabus analysis, weighted notes, worked examples, practice sets | none |
| [research](skills/research/SKILL.md) | Only what is new since the last check, with every claim sourced | feed-reader, json-tools |

[skills/README.md](skills/README.md) has the install steps, Antigravity first, and says plainly what a headless run proved and what it did not: the pipeline mechanics and the rule checker are proven, Antigravity loading the skills is not, and neither is live publishing.

## How the repository is built

The logic lives once per capability in `packages/ -core/`, with no host APIs in it. `node build.mjs` writes each single-file server from its core, and `node build.mjs --check` fails if a committed server file is out of date, so a server and its core cannot drift apart. The AntiGem packages below are built from the same cores, so a safety rule cannot exist in one route and not the other.

## What is verified

Every server is run as a real child process over stdio by its own test suite, and by a protocol-compliance suite that checks the handshake, `server/discover`, version negotiation, tool schemas, result shapes and error codes against the current specification.

| Server | Checks |
| --- | --- |
| News Studio | 33 |
| JSON Tools | 27 |
| Feed Reader | 22 |
| WordPress Drafts | 34 |
| YouTube Studio | 35 |
| mcp-bootaudit | 65 (25 protocol, 40 fixtures) |
| All five built from the shared cores | 21 protocol-compliance checks each, 105 in total |

Client verification, stated plainly: the official MCP TypeScript SDK client connects to all five shared-core servers, lists their tools and runs real calls, and a raw JSON-RPC client runs the protocol checks. mcp-bootaudit has its own protocol suite against its committed bundle, run over stdio. Claude Desktop, Codex, Cursor and Antigravity have not been clicked through on a real machine; the install guides say so where it matters. Every transcript in `docs/transcripts` is output from a real run.

## What already exists, and what this adds

The categories here are not empty, and this repository does not pretend they are.

- Fetching a page as text: `mcp-server-fetch` in the official [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers) repository. Nothing here re-implements it.
- Reading and writing files: `server-filesystem`, from the same repository. Nothing here re-implements it either.
- Feeds: [richardwooding/feed-mcp](https://github.com/richardwooding/feed-mcp), 43 stars and maintained, reads RSS, RDF and Atom. Ours adds `check_feed`'s memory of what it has already reported; the category belongs to something maintained, and that is worth knowing before you pick one.
- MCP config diagnosis: three projects came first - [fenil210/mcp-doctor](https://github.com/fenil210/mcp-doctor), [LSUFN/doctor-mcp-cli](https://github.com/LSUFN/doctor-mcp-cli) and [useless-rs/mcpmedic](https://github.com/useless-rs/mcpmedic). Ours is `mcp-bootaudit`, renamed from mcp-doctor because arriving as the fourth project with that name was not honest.
- JSON, WordPress and YouTube: several small projects each (`json-mcp-server`, `wordpress-mcp-server`, `youtube-channel-mcp` and others). Nothing dominates, and nothing here claims the category.

What is defensible about the servers that remain: each is one file with no dependencies and no build step on your side, they speak both protocol eras, and `mcp-bootaudit` starts every server it finds, measures what each tool surface costs in tokens, and reports a tool that lies about being read-only. That is the claim, and it stops there.

## The AntiGem plugin packages

The same capabilities also ship as AntiGem plugin packages, for that app's own extension system. AntiGem is one client among the others above, not the target: the servers are the product, and the packages are a second way to reach the same code.

- `news-studio/`, `wp-drafts/`, `feed-reader/`, `json-tools/`, `youtube-studio/` hold the packages, one folder each
- `antigem-plugins.json` is the index the app reads
- `INSTALL.txt` is the phone install, step by step
- [docs/antigem-plugins.md](docs/antigem-plugins.md) has the detail: what a plugin is in that model, how to connect one, what is verified, and the limits the app enforces

## Layout

```
servers/ the MCP servers, one file each
 news-studio/news-mcp.mjs
 youtube-studio/youtube-mcp.mjs
 json-tools/json-mcp.mjs
 feed-reader/feed-mcp.mjs
 wp-drafts/wp-mcp.mjs
 mcp-bootaudit/mcp-bootaudit.mjs
 _shared/ the stdio transport and the Node host pieces, injected at build
packages/ the logic, one core per capability, no host APIs
 news-core/ json-core/ feed-core/ wp-core/ youtube-core/ bootaudit-core/
skills/ the skill pack, one folder per skill
docs/
 install-*.md one install guide per agent
 antigem-plugins.md the plugin packages, in detail
 transcripts/ real sessions, one per server
 images/ those sessions as pictures
news-studio/ wp-drafts/ feed-reader/ the AntiGem plugin packages
json-tools/ youtube-studio/
antigem-plugins.json the plugin index the app reads
build.mjs writes each single-file server from its core
```

## Licence

MIT. See [LICENSE](LICENSE). Use it, change it, ship it; keep the copyright line.
