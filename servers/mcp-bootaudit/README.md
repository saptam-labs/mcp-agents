# mcp-bootaudit MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration.** It reads the configs your clients already wrote, so there is nothing to set up.

One file, `mcp-bootaudit.mjs`. Copy it anywhere and run it.

## Why this exists

A sweep of 23,142 public MCP configs in December 2026 found about 300 that start npm packages which do not exist ([modelcontextprotocol/servers#6018](https://github.com/modelcontextprotocol/servers/issues/6018)). A config like that fails silently: the agent does not crash, it just never has the tool, and nobody notices for a week.

```sh
node mcp-bootaudit.mjs --check
```

That starts each server your configs name, once, and tells you what is dead, wasteful or unsafe. On the config from that issue it prints:

```
  fetch  npx -y @modelcontextprotocol/server-fetch
  FAIL package-exists: npm package @modelcontextprotocol/server-fetch does not exist. This config starts nothing, and the agent loses the tool without an error.
  FAIL starts: It exited before answering (code 1). It said: npm error 404 ...
```

and `--fix` turns it into `uvx mcp-server-fetch`, after printing the diff.

## Run it

```sh
npx -y github:saptam-labs/mcp-agents mcp-bootaudit
```

Nothing to clone: that fetches this repository and starts this server. It prints nothing and waits, which is the server listening on stdin; send it one request to see the tools:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx -y github:saptam-labs/mcp-agents mcp-bootaudit
```

With the file on your disk, from this folder:

```sh
node mcp-bootaudit.mjs                        # speak MCP over stdio (the default)
node mcp-bootaudit.mjs --scan                 # where are my configs, what is in them
node mcp-bootaudit.mjs --check                # check every server in every config
node mcp-bootaudit.mjs --check --json         # the same, for a script
node mcp-bootaudit.mjs --fix --config FILE    # show the diff for the unambiguous fixes
node mcp-bootaudit.mjs --fix --config FILE --apply
```

Exit codes: `0` pass or warnings only, `1` failures, `2` usage error. That is what makes it usable in CI.

Options: `--config PATH`, `--root DIR` (repeatable, for project configs), `--clients a,b`, `--offline`, `--timeout MS`, `--record-baseline`, `--baseline PATH`, `--state DIR`, `--apply`.

Its own state is one directory, `~/.mcp-bootaudit` by default (`--state DIR` or `MCP_DOCTOR_STATE` changes it), and it holds nothing but recorded baselines. It writes nothing next to a config unless you ask for a baseline there, and `--apply` keeps a `.bak`.

## Add it to an agent

```json
{
  "mcpServers": {
    "mcp-bootaudit": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-bootaudit.mjs"]
    }
  }
}
```

Anything that can start a stdio MCP server can run this.

## What it looks at

Seven clients, user and project level:

| Client | Where |
| --- | --- |
| Claude Code | `~/.claude.json`, `.mcp.json` |
| Claude Desktop | `claude_desktop_config.json` in the platform's app-support folder |
| Cursor | `~/.cursor/mcp.json`, `.cursor/mcp.json` |
| VS Code | the user `mcp.json`, `.vscode/mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Codex | `~/.codex/config.toml` |
| Kimi Code | `~/.kimi-code/mcp.json`, `.kimi-code/mcp.json` |

JSON with comments and trailing commas is accepted, because real configs have them. TOML is read by a small reader that understands `[mcp_servers.name]` tables and says so when it does not understand something.

## The tools

- `bootaudit_scan` — lists the config files found and the servers in each. Starts nothing.
- `bootaudit_check` — for every server: does the package exist (npm or PyPI), is the command on PATH, does the server start and answer, does it expose tools, does every tool have a name, description and object schema, does any tool claim `readOnlyHint` while being named like a write, how many tokens the tool surface costs on every request, do two servers expose the same tool name, and which referenced environment variables are empty. It can record the tool list as a baseline, so a later run reports which tools were added or removed.
- `bootaudit_fix` — plans only the fixes that are unambiguous: a config that starts an npm package the project moved off npm. Prints a diff first, writes nothing without `apply`, keeps a `.bak`, and only applies a change whose replacement it verified against the registry.

## What it gets right, and what it will not do

- It starts each server once and kills it. That is the only way to catch a config that looks perfect and is dead, but it does mean a server with side effects on startup will run them.
- A missing package is reported as a failure, not a guess. Offline, it says the check was skipped instead of pretending it passed.
- `bootaudit_fix` only touches the five npm packages whose replacement is known and checked. Everything else is reported for a human to decide. It does not rewrite URLs, environment variables, or servers it does not recognise.
- The token estimate is characters divided by four. It is a rough number for comparing one server to another, not a bill.
- It reads configs; it never edits a client's own settings, never installs anything, and never contacts anything except the npm and PyPI registries.
- A server that answers `initialize` but hangs on `tools/list` is reported as a timeout, with whatever it printed on stderr.
- It does not judge whether a tool is useful, only whether it is reachable, described, and honestly labelled.

## What already exists, and what this adds

Three projects already read MCP configs and report what is broken, and none of them is new:

- [fenil210/mcp-doctor](https://github.com/fenil210/mcp-doctor), Python, local-first diagnostics for MCP and AI coding-agent plugin setups across Claude, Codex, Cursor, VS Code, Windsurf, Zed, Cline, Roo and OpenCode.
- [LSUFN/doctor-mcp-cli](https://github.com/LSUFN/doctor-mcp-cli), JavaScript, diagnoses broken MCP configs for Claude, Cursor, VS Code and others.
- [useless-rs/mcpmedic](https://github.com/useless-rs/mcpmedic), a single Rust binary that scans, doctors, diffs and syncs MCP servers across the same clients.

This was called mcp-doctor until now, which was the wrong name to arrive with: it is the fourth project in a category that already had three. It is called mcp-bootaudit because that is what it does - it boots every server your configs name, once, and audits what comes back.

What it does that those do not, in plain terms:

- It starts every server in every config it finds, so a config that looks perfect and is dead is reported as dead. That is the failure the static checks cannot see.
- It measures what each server's tool definitions cost in tokens on every request, per server and in total, which is the thing people feel as "the agent got worse after I added servers" without being able to name it.
- It flags a tool that declares `readOnlyHint` while being named like a write.
- It speaks both protocol eras, so it can talk to servers written for the old handshake and to servers written for the current one.
- It is one file with no dependencies and no build step, and it runs as a CLI as well as an MCP server, with exit codes for CI.

That is the claim. It is not a better mcp-doctor, it is the same job done by a tool that starts things and counts tokens; if the other three are what you want, use them.

## Tested, and not tested

`node servers/mcp-bootaudit/test/spec.mjs` runs 25 protocol checks against the real bundle over stdio: both protocol eras, discover, version fallback, bad params, unknown tools and methods, parse errors, notifications.

`node servers/mcp-bootaudit/test/fixtures.mjs` runs 40 checks against real fixtures: a config broken in ten different ways (a server that exits, one that never answers, a tool with no schema, a lying `readOnlyHint`, a 4,000-token tool description, a missing binary, an empty variable, a duplicate tool name), a TOML config, a project scan, a clean config, drift against a recorded baseline, and the issue-6018 config end to end.

Not tested: a real Claude Desktop, Cursor, VS Code, Windsurf or Codex installation. The config paths are from each client's documentation; the formats are covered by fixtures, not by the clients themselves. If a client changes where it keeps its config, that path is wrong until someone says so.

The old name still works where it is cheap to keep it: the tool names `doctor_scan`, `doctor_check` and `doctor_fix` are accepted as aliases, and `MCP_DOCTOR_STATE` is still read if `MCP_BOOTAUDIT_STATE` is not set. The file name is not kept, because a second copy of a single-file tool is exactly the drift this repository builds against.
