# Webpage Reader MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration at all:** it holds no state, so there is nothing to configure.

One file, `webpage-mcp.mjs`. Copy it anywhere and run it.

![A real session with webpage-reader](../../docs/images/webpage-reader-session.png)


## Try it in a minute

```
Read https://example.com as text and tell me its title.
```

What comes back, from `docs/transcripts/webpage-reader.txt`:

```
fetch_page_text {"url":"https://example.com","max_chars":2000}
  -> {"url":"https://example.com/","status":200,"ok":true,"content_type":"text/html",
      "title":"Example Domain","chars":171,"truncated":false,"text":"Example Domain ..."}
```

## Run it

```sh
node webpage-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout.

## Add it to an agent

```json
{
  "mcpServers": {
    "webpage-reader": {
      "command": "node",
      "args": ["/absolute/path/to/webpage-mcp.mjs"]
    }
  }
}
```

Anything that can start a stdio MCP server can run this.

## The tool

`fetch_page_text` takes a `url` and an optional `max_chars` (2000 to 60000, default 20000) and returns:

- `title`, the page's own title
- `text`, the readable text: scripts, styles and tags gone, entities decoded, paragraphs kept
- `status`, `url` (after redirects), `content_type`, `charset_used`
- `chars`, `truncated`, and `warning` when the page came back almost empty

It is cheaper than opening a browser and far cheaper than pasting a page into a conversation.

## What it gets right, and what it will not do

- The page is decoded with its own character set, from the header or a `<meta>` tag, so a windows-1252 page does not come back as mojibake.
- A PDF, image, audio or video is refused with a sentence instead of returned as garbage.
- A 404 or 500 is an error with the status, not a page of error HTML passed off as text.
- A page that renders its text in the browser comes back with a warning that it probably did, rather than an empty string and no explanation.
- It does not log in and has no cookies, so a page behind a sign-in is not readable.
- 25 second timeout per request.

## Safety rules

- Read-only. It fetches and returns text; it never posts, edits or deletes anything anywhere.
- It holds no state, so there is nothing to leak and nothing to clear.
- It refuses non-text content types instead of guessing, and reports an HTTP error as an error rather than passing off a page of error HTML as the article.

## What is tested, and what is not

27 automated checks run the real server as a child process over stdio, against a local web server: a normal page, a windows-1252 page decoded from the header and from a `<meta>` tag, plain text, a redirect, a 404, a PDF, an empty shell page with its warning, `max_chars` truncation, a bad URL and an unreachable host. Every error message is checked for being a sentence.

Not tested: a real login-protected page (it has no cookies, by design), and any site that blocks non-browser clients. A page that needs JavaScript to render will come back short with a warning; that is the honest answer rather than a failure.

## Which clients this was exercised with

- **The official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), over stdio: connect, `tools/list`, and real `tools/call` runs. That is the same client library most desktop and editor clients use.
- **A raw JSON-RPC client** of my own, over stdio, which is how the protocol-level checks below are run.
- **AntiGem**, as a custom stdio MCP server (see `docs/install-antigem.md`).

Not exercised: Claude Desktop, Codex, Cursor and Antigravity on a real machine. They all take the same stdio command, and the handshake, tool list and result shape are verified against the specification and the SDK, but I have not clicked through their install screens. The install guides in `docs/` say so where it matters.
