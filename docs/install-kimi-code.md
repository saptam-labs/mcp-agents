# Install a server in Kimi Code CLI

Kimi Code CLI keeps its MCP servers in `~/.kimi-code/mcp.json`, or in `.kimi-code/mcp.json` at the root of a project. It also installs this whole repository as a plugin, which is one command from inside a session.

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

You do not need npm, and there is nothing to install with it. The servers are single files with no dependencies. Kimi Code CLI itself is a separate install; this page assumes you already have `kimi` working.

## 2. Pick a route

**Plugin route, one command.** Inside a Kimi session:

```text
/plugins install https://github.com/saptam-labs/mcp-agents
/reload
```

That installs all six servers plus the three skills in `skills/`. To drop the ones you do not want:

```text
/plugins mcp disable mcp-agents wp-drafts
/plugins mcp disable mcp-agents youtube-studio
/reload
```

**Manual route, one entry per server.** If you would rather see the config, or you only want one server, use `mcp.json` as described below.

## 3. The manual route

Get the file you want out of a clone. Every server is one file:

| Server | File | Needs a setting |
| --- | --- | --- |
| News Studio | `servers/news-studio/news-mcp.mjs` | no |
| Feed Reader | `servers/feed-reader/feed-mcp.mjs` | no |
| JSON Tools | `servers/json-tools/json-mcp.mjs` | no |
| WordPress Drafts | `servers/wp-drafts/wp-mcp.mjs` | site URL and application password |
| YouTube Studio | `servers/youtube-studio/youtube-mcp.mjs` | one-time Google authorisation |
| mcp-bootaudit | `servers/mcp-bootaudit/mcp-bootaudit.mjs` | no |

Write down the full path to the one you want. On macOS or Linux that looks like `/Users/you/mcp/news-mcp.mjs`; on Windows like `C:\\mcp\\news-mcp.mjs`.

Open `~/.kimi-code/mcp.json` (`%USERPROFILE%\\.kimi-code\\mcp.json` on Windows). If it does not exist, create it, and paste:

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

A second server is a second entry in the same object. Paths must be absolute: `~` and relative folders are not expanded.

A project can have its own `.kimi-code/mcp.json` at the repository root. Kimi asks you to trust a workspace before it runs the commands in a project-level file, which is worth knowing before you copy one from somewhere else.

## 4. Reload

`/reload` inside a session, or start a new session. Run `/mcp` to see the connection status of each server.

## Check it worked

Ask the agent:

> Which tools do you have from news-studio?

You should see `news_sources`, `news_pull` and the rest of the News Studio tools. If the tools are missing, go to the table below.

## If it does not work

| What you see | What it means |
| --- | --- |
| The tools do not appear at all | The config file has a typo, or the session was not reloaded. JSON is unforgiving: one missing comma and the whole file is ignored. |
| "command not found: node" | Kimi cannot find Node. Put the full path to Node in `command` instead of just `node`: on macOS try `/usr/local/bin/node` or `/opt/homebrew/bin/node`, on Windows `C:\\Program Files\\nodejs\\node.exe`. |
| The server shows as failed in `/mcp` | The path to the `.mjs` file is wrong. Use the absolute path, with no `~` and no relative folders. |
| It worked, then stopped after an edit | The file moved, or the path has a space in it and was not quoted. |
| A project-level config is ignored | The workspace is not trusted. Kimi runs project-level servers only in workspaces you have marked as trusted. |
| The plugin installs but no tools appear | Run `/plugins info mcp-agents` and read the diagnostics, then `/plugins mcp enable mcp-agents <server>` and `/reload`. |

## What is verified, and what is not

The manual route uses the `mcpServers` shape Kimi documents, with the same `command`, `args` and `env` fields every other client uses, so a config that works in Claude Desktop or Cursor works here unchanged.

The plugin manifest follows the shape Kimi documents for plugin-declared stdio servers: `command` on `PATH`, `cwd` set to `./`, and script paths relative to the plugin root. **It has not been run against a live Kimi session yet.** If the plugin route does not start the servers, the manual route above is the fallback, and the fix belongs in `kimi.plugin.json`.
