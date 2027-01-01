# Install a server in any MCP client

These servers speak MCP over stdio: JSON-RPC, one message per line, on stdin and stdout. Any client that can start a command can run them. There is no HTTP endpoint to host and no port to open.

## The one line

```sh
npx -y github:saptam-labs/mcp-agents news-studio
```

No clone and no path to type: npm fetches this repository itself, so the only requirement is Node 18 or newer. Swap `news-studio` for `youtube-studio`, `json-tools`, `feed-reader`, `wp-drafts` or `mcp-bootaudit`.

Everything below still works if you would rather keep the files on your own machine, and that is the better route when there is no network at start-up.

## 1. Check you have Node

Open a terminal and run:

```sh
node --version
```

You need **v18 or newer**. If the command is missing or older, install Node from [nodejs.org](https://nodejs.org) (the LTS button), then close and reopen the terminal.

You do not need npm, and there is nothing to install with it. The servers are single files with no dependencies.

## 2. Get the file you want

Every server is one file. Download it, or copy it out of a clone, and put it somewhere you will remember:

```
servers/news-studio/news-mcp.mjs
```

Write down the full path to it. On macOS or Linux that looks like `/Users/you/mcp/news-mcp.mjs`; on Windows like `C:\\mcp\\news-mcp.mjs`.

All six:

| Server | File |
| --- | --- |
| News Studio | `servers/news-studio/news-mcp.mjs` |
| JSON Tools | `servers/json-tools/json-mcp.mjs` |
| Feed Reader | `servers/feed-reader/feed-mcp.mjs` |
| WordPress Drafts | `servers/wp-drafts/wp-mcp.mjs` |
| YouTube Studio | `servers/youtube-studio/youtube-mcp.mjs` |
| mcp-bootaudit | `servers/mcp-bootaudit/mcp-bootaudit.mjs` |

## 3. The values every client asks for

| Field | Value |
| --- | --- |
| Transport | stdio (sometimes called "local" or "command") |
| Command | `node` |
| Arguments | the absolute path to the `.mjs` file |
| Environment | nothing needed |
| Working directory | nothing needed |

Most clients take a JSON block like this:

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

Some take a command line instead. That form is simply:

```sh
node /absolute/path/to/news-mcp.mjs
```

## 4. Check it by hand first

If a client will not connect, test the server on its own. Paste these two lines into a terminal, one after the other:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' | node /absolute/path/to/news-mcp.mjs
echo '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | node /absolute/path/to/news-mcp.mjs
```

The first prints the server's name, version and the protocol versions it speaks. The second prints every tool with its schema. If those work, the server is fine and the problem is in the client's config.

## What the servers support

- The current protocol revision, `2026-07-28`, including `server/discover` and per-request version metadata.
- The handshake revisions `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`, through `initialize`.
- `tools/list`, `tools/call`, `ping`, and the standard error codes: `-32700` for a line that is not JSON, `-32601` for an unknown method, `-32602` for bad tool arguments, `-32022` for a protocol version the server does not speak.

## Check it worked

Start a new chat in your client and ask:

> Which tools do you have from news-studio?

You should see the seven News Studio tools. If the agent says it has no such tools, go to the troubleshooting table at the bottom.

## If it does not work

| What you see | What it means |
| --- | --- |
| The tools do not appear at all | The config file has a typo, or the app was not restarted. JSON is unforgiving: one missing comma and the whole file is ignored. |
| "command not found: node" | The app cannot find Node. Put the full path to Node in `command` instead of just `node`: on macOS try `/usr/local/bin/node` or `/opt/homebrew/bin/node`, on Windows `C:\\Program Files\\nodejs\\node.exe`. |
| "no reply" or the server shows as failed | The path to the `.mjs` file is wrong. Use the absolute path, with no `~` and no relative folders. |
| It worked, then stopped after an edit | The file moved, or the path has a space in it and was not quoted. |
