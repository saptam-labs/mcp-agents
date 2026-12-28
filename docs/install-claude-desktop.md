# Install a server in Claude Desktop

Claude Desktop reads one JSON file and starts the server itself. Ten minutes if Node is already installed.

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

All seven:

| Server | File |
| --- | --- |
| News Studio | `servers/news-studio/news-mcp.mjs` |
| Webpage Reader | `servers/webpage-reader/webpage-mcp.mjs` |
| JSON Tools | `servers/json-tools/json-mcp.mjs` |
| Feed Reader | `servers/feed-reader/feed-mcp.mjs` |
| WordPress Drafts | `servers/wp-drafts/wp-mcp.mjs` |
| YouTube Studio | `servers/youtube-studio/youtube-mcp.mjs` |
| Phone Files | `servers/phone-files/files-mcp.mjs` |

## 3. Open the config file

Claude Desktop keeps its settings in a file called `claude_desktop_config.json`:

| System | Where it lives |
| --- | --- |
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\\Claude\\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

If the file does not exist, create it. If the folder does not exist, the app has never been run: open Claude Desktop once, then look again.

## 4. Paste this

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

Change the path to the one you wrote down. To add a second server, add a second entry inside `mcpServers`, separated by a comma:

```json
{
  "mcpServers": {
    "news-studio": { "command": "node", "args": ["/absolute/path/to/news-mcp.mjs"] },
    "json-tools": { "command": "node", "args": ["/absolute/path/to/json-mcp.mjs"] }
  }
}
```

## 5. Quit and reopen Claude Desktop

Not just the window: quit the app completely, then start it again. The server is started when the app starts.

## Check it worked

Start a new chat in Claude Desktop and ask:

> Which tools do you have from news-studio?

You should see `news_sources`, `news_pull`, `news_brief`, `news_read`, `news_draft`, `news_queue` and `news_mark`. If the agent says it has no such tools, go to the troubleshooting table at the bottom.

## If it does not work

| What you see | What it means |
| --- | --- |
| The tools do not appear at all | The config file has a typo, or the app was not restarted. JSON is unforgiving: one missing comma and the whole file is ignored. |
| "command not found: node" | The app cannot find Node. Put the full path to Node in `command` instead of just `node`: on macOS try `/usr/local/bin/node` or `/opt/homebrew/bin/node`, on Windows `C:\\Program Files\\nodejs\\node.exe`. |
| "no reply" or the server shows as failed | The path to the `.mjs` file is wrong. Use the absolute path, with no `~` and no relative folders. |
| It worked, then stopped after an edit | The file moved, or the path has a space in it and was not quoted. |

## If you would rather not add a server at all

A server can also become a command line tool, so your agent never carries its tool definitions. Download `mcp2cli.mjs` next to the other file, then:

```sh
node mcp2cli.mjs --generate --server "node news-mcp.mjs" --name news --out news-cli
node news-cli/news.mjs --list
node news-cli/news.mjs news_pull --json '{"limit":5}'
```

That writes `news-cli/news.mjs` (one subcommand per tool) and `news-cli/SKILL.md` (the same tools for a client that reads skills). Details: [servers/mcp2cli/README.md](../servers/mcp2cli/README.md).
