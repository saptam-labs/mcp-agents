# Install a server in AntiGem

AntiGem is the Android app these servers were built alongside. It can start a server as a **custom MCP server**, per agent, from its settings screen. Nothing here needs a config file.

## The one line

```sh
npx -y github:saptam-labs/mcp-agents news-studio
```

No clone and no path to type: npm fetches this repository itself, so the only requirement is Node 18 or newer. Swap `news-studio` for `youtube-studio`, `json-tools`, `feed-reader`, `wp-drafts` or `mcp-bootaudit`.

Everything below still works if you would rather keep the files on your own machine, and that is the better route when there is no network at start-up.

In AntiGem the custom server takes a command and its arguments, so the same line fits: command `npx`, arguments `-y github:saptam-labs/mcp-agents news-studio`. That needs Node inside AntiGem's own terminal (`pkg install nodejs`); downloading the single file is lighter on a phone and needs no network after the first download.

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

## 3. Add it to an agent

In AntiGem: **Settings → the agent you use (Claude Code, Codex, OpenCode or Antigravity) → MCP servers → Custom server**.

- Kind: **stdio** (a command)
- Name: `news-studio`
- Command: `node`
- Arguments: the full path to `news-mcp.mjs`

If `node` is not found, install it in AntiGem's terminal first: `pkg install nodejs`.

## 4. Start a new chat

The server is started when a chat starts. The settings screen shows its state: **Connected · 7 tools** is what you want.

## Check it worked

Start a new chat in AntiGem and ask:

> Which tools do you have from news-studio?

You should see the seven News Studio tools. If the agent says it has no such tools, go to the troubleshooting table at the bottom.

## Also: the same servers as AntiGem plugins

There is a second, older route: the plugin packages at the top of this repository, installed as ZIPs from **Settings → Custom AntiGem Plugins**. Those run inside the app rather than as a separate process. Both routes have the same rules; the servers are the portable ones.

## If it does not work

| What you see | What it means |
| --- | --- |
| The tools do not appear at all | The config file has a typo, or the app was not restarted. JSON is unforgiving: one missing comma and the whole file is ignored. |
| "command not found: node" | The app cannot find Node. Put the full path to Node in `command` instead of just `node`: on macOS try `/usr/local/bin/node` or `/opt/homebrew/bin/node`, on Windows `C:\\Program Files\\nodejs\\node.exe`. |
| "no reply" or the server shows as failed | The path to the `.mjs` file is wrong. Use the absolute path, with no `~` and no relative folders. |
| It worked, then stopped after an edit | The file moved, or the path has a space in it and was not quoted. |
| The plugin card says a folder name is taken | Choose another folder name, or update the existing plugin instead. |
