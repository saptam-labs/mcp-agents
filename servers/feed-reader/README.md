# Feed Reader MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration:** it keeps what it has already reported in `~/.feed-reader` unless you tell it otherwise.

One file, `feed-mcp.mjs`. Copy it anywhere and run it.

## Run it

```sh
node feed-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout.

Optional, and the only setting there is:

```sh
node feed-mcp.mjs --state /path/to/a/folder     # or set FEED_READER_STATE
```

## Add it to an agent

```json
{
  "mcpServers": {
    "feed-reader": {
      "command": "node",
      "args": ["/absolute/path/to/feed-mcp.mjs"]
    }
  }
}
```

Anything that can start a stdio MCP server can run this.

## The tools

| Tool | What it does |
| --- | --- |
| `fetch_feed` | Read a feed now and return its items: title, link, published date and a summary. Nothing is remembered, so a repeat call returns the same list. |
| `check_feed` | The same, but returns only the items it has not reported before, and remembers what it has seen. The first check for a feed returns everything and says so. |
| `list_feeds` | Every feed it has checked, with how many times and when it was last checked. |

## What it gets right

- RSS 2.0, RSS 1.0 (RDF) and Atom all parse, with entities and CDATA decoded.
- Relative links are resolved against the feed address, so `/story` comes back as a full URL.
- Duplicate items inside one feed are dropped.
- A page that is not a feed, a 404 and a feed that hangs each come back as a sentence rather than a stack trace, and a hang stops at 15 seconds.
- 20 items by default, 100 at most per call.

## Safety rules

- Read-only. It fetches feeds and remembers item ids; it never posts, edits or deletes anything anywhere.
- It holds no credentials and has no cookies, so a private feed is not readable.
- What it remembers is a list of item ids per feed in its own state directory, capped at 300 per feed, plus a small index of the feeds it has checked. Nothing else is stored.

## What is tested, and what is not

22 automated checks run the real server as a child process over stdio, against a local fixture web: RSS with a duplicate item and a relative link, Atom, RDF, the item limit, a first check reporting everything, a second check reporting nothing new, the feed index, seen state surviving a process restart, the state directory moved by `--state` and by the environment variable, and sentences for a page that is not a feed, a 404, a bad URL, an unreachable host, a feed that hangs and an unknown tool.

Not tested: a live feed from a major publisher. Those depend on their markup and their rate limits, and a feed with unusual namespacing is the most likely thing to surprise the parser.
