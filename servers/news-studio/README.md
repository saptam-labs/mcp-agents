# News Studio MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration:** it keeps its state in `~/.news-studio` unless you tell it otherwise.

One file, `news-mcp.mjs`. Copy it anywhere and run it.

![A real session with news-studio](../../docs/images/news-studio-session.png)


## Try it in a minute

Add a real feed, pull it, and see the queue:

```
Add the Hacker News front page as a source, pull it, and show me the three freshest items.
```

What comes back, from the run in `docs/transcripts/news-studio.txt`:

```
news_sources {"action":"add","url":"https://hnrss.org/frontpage","name":"Hacker News"}
  -> {"added":{"url":"https://hnrss.org/frontpage","name":"Hacker News","weight":1,...},"count":1}

news_pull {"limit":3}
  -> {"sources_ok":1,"sources_failed":[],"new_items":10,"returned":3,
      "items":[{"id":"i3j040e","title":"JSON Huang: an algorithm for parsing JSON on GPUs",
                "age_minutes":56,"score":0.374,...}]}
```

## Run it

```sh
npx -y github:saptam-labs/mcp-agents news-studio
```

Nothing to clone: that fetches this repository and starts this server. It prints nothing and waits, which is the server listening on stdin; send it one request to see the tools:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx -y github:saptam-labs/mcp-agents news-studio
```

With the file on your disk, from this folder:

```sh
node news-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout. Point any MCP-capable agent at it.

Optional, and the only setting there is:

```sh
node news-mcp.mjs --state /path/to/a/folder     # or set NEWS_STUDIO_STATE
```

## Add it to an agent

Most agents take a JSON block like this. Use the absolute path to the file you copied.

```json
{
  "mcpServers": {
    "news-studio": {
      "command": "node",
      "args": ["/absolute/path/to/news-mcp.mjs"]
    }
  }
}
```

With a state directory of your own:

```json
{
  "mcpServers": {
    "news-studio": {
      "command": "node",
      "args": ["/absolute/path/to/news-mcp.mjs", "--state", "/home/me/news"]
    }
  }
}
```

Where that block goes depends on the agent: `claude_desktop_config.json` for Claude Desktop, `~/.codex/config.toml` or its MCP settings for Codex, the MCP servers screen for AntiGem (see the bottom of this file), and so on. Anything that can start a stdio MCP server can run this.

## What it does

One workflow, not a pile of tools. The state is a queue that survives restarts, so a run can stop and pick up where it left off.

| Tool | What it does |
| --- | --- |
| `news_sources` | List, add or remove feeds, each with a weight. Up to 20. |
| `news_pull` | Fetch every source, drop what it has already seen, rank what is new by freshness and weight, and return the top items with their age in minutes. A dead feed is named in `sources_failed` and does not stop the others. |
| `news_brief` | The queue with no network at all. This is what a repeated run starts with. |
| `news_read` | Fetch one item and return its readable text, and mark it read. |
| `news_draft` | Save a finished article as a plain-text draft file, with a labelled header, and mark the item drafted. |
| `news_queue` | Counts by status and the items in each. |
| `news_mark` | Set an item to new, read, drafted, skipped or published. |

Scoring is `weight / (1 + age_hours)^1.5`, so a fresh item at weight 1 beats a six-hour-old one by about sixteen times. Items older than `max_age_hours` (36 by default) never enter the queue.

## What it writes

```
~/.news-studio/
  state.json      the source list and the queue
  drafts/
    2026-12-27-late-winner-sends-the-derby-wild.txt
```

Drafts are plain text so any editor opens them: a header of `Key: value` lines (headline, source, feed, item URL, published, drafted, tags, image, words, notes), a rule, then the body. A second draft with the same headline gets `-2` in its name instead of overwriting the first.

Nothing else leaves the machine. It reads feeds and article pages over HTTP and writes only inside its state directory.

## What it will not do

- It does not publish anything, and it holds no credentials.
- It does not open a browser or run JavaScript from a page. If a page renders its text in the browser, `news_read` returns the little it got rather than pretending.
- It cannot fetch a page behind a login, because it has no cookies.

## AntiGem, if you want it there too (optional)

AntiGem runs plugins inside the app and cannot start this process, so the phone route is its own package: the `news-studio` folder in this repository, installed as a ZIP from **Settings → Custom AntiGem Plugins**. Same behaviour, same guards, with state in the app's storage and drafts in `~/news-drafts`. If you would rather run this server on the phone, AntiGem can start it as a custom MCP server: **Settings → Claude Code (or OpenCode, Codex, Antigravity) → MCP servers → Custom server → stdio**, command `node`, argument the path to `news-mcp.mjs`.

## Safety rules

- It writes only inside its state directory, and a second draft with the same headline gets `-2` in its name instead of overwriting the first.
- It holds no credentials and publishes nothing. There is no tool that can send, post or delete anything on a site.
- A feed that returns HTML, a feed that 404s and a feed that hangs are each named in the result and do not stop the others.

## What is tested, and what is not

33 automated checks run the real server as a child process over stdio: the MCP handshake, `tools/list`, ping, an unknown method, a full run against a local fixture feed (add a source, pull, a second pull reporting nothing new, brief, read with truncation, draft written to disk with its header checked, a second draft colliding, queue counts, mark published), state surviving a process restart, the state directory moved by `--state` and by the environment variable, a page that is not a feed, and sentences for a bad URL, no sources, an unknown tool, a missing item, a bad status and a missing body. A line of garbage on stdin gets a parse error and the server keeps serving.

Not tested: a live feed from a major publisher, which depends on their markup and their rate limits, and any page behind a login. Feed parsing covers RSS 2.0, RSS 1.0 (RDF) and Atom, which is what the format allows; a feed with unusual namespacing is the most likely thing to surprise it.

## Which clients this was exercised with

- **The official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), over stdio: connect, `tools/list`, and real `tools/call` runs. That is the same client library most desktop and editor clients use.
- **A raw JSON-RPC client** of my own, over stdio, which is how the protocol-level checks below are run.
- **AntiGem**, as a custom stdio MCP server (see `docs/install-antigem.md`).

Not exercised: Claude Desktop, Codex, Cursor and Antigravity on a real machine. They all take the same stdio command, and the handshake, tool list and result shape are verified against the specification and the SDK, but I have not clicked through their install screens. The install guides in `docs/` say so where it matters.
