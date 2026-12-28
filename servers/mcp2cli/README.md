# mcp2cli MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration.** It reads an MCP server's tool list and writes two files: a command line tool with one subcommand per tool, and a `SKILL.md` that describes the same tools for a client that only understands skills.

One file, `mcp2cli.mjs`. Copy it anywhere and run it.

## Why this exists

An MCP server is only useful to an agent that speaks MCP and carries its tool definitions in context on every request. Whether that is the right shape is a live argument, and not a settled one:

- "You said no MCP" (687 points, 363 comments, [Hacker News, September 2026](https://news.ycombinator.com/item?id=49906637)) is a team explaining why they moved away from MCP. Its most visible replies push back: MCP earns its place because it is widely supported, because the server holds the integration and the model does not, and because a team needs observability and a deployment story that a pile of scripts does not give it.
- "Claude Skills are awesome, maybe a bigger deal than MCP" (738 points, [Hacker News, October 2025](https://news.ycombinator.com/item?id=45619537)) argues that skills may end up mattering more.

This tool settles none of that. It takes one narrow line of the argument: if you already have a server, and your agent does not speak MCP, or you would rather work in a terminal, you can get a command line tool and a skill from the same tool list, without carrying the definitions in context. Nothing about the server changes, and nothing is lost by having both.

The closest existing tool is [mcpskills-cli](https://github.com/dhanababum/mcpskills-cli) (63 stars, MIT). It connects over Streamable HTTP and writes a skill with schema docs and a call script in the language you choose. We could not find one that takes a stdio server - the kind already sitting in a client config - and writes a standalone command line tool with one subcommand per tool, plus the skill, from the same tool list.

So this does both, from the same source, so they cannot drift from the server:

```sh
node mcp2cli.mjs --generate --server "node servers/news-studio/news-mcp.mjs" --name news --out news-cli
```

```
news-cli/news.mjs     one subcommand per tool, JSON in, JSON out
news-cli/SKILL.md     the same tools, for a client that reads files
```

Nothing about the server changes. It is not wrapped, patched or re-implemented: the generated tool starts the same server the agent would have started, makes one call, and stops it.

## Run it

```sh
node mcp2cli.mjs --inspect --name news            # read a server from a client config
node mcp2cli.mjs --generate --name news --out ./news-cli
node mcp2cli.mjs --scan                           # which configs are on this machine
node mcp2cli.mjs --server "node ./x-mcp.mjs"      # or point it at a command directly
node mcp2cli.mjs                                  # speak MCP over stdio (the default)
```

Options: `--name`, `--config PATH`, `--server "cmd args"`, `--clients a,b`, `--out DIR`, `--force`, `--dry-run`, `--description`, `--timeout MS`, `--json`.

Exit codes: `0` ok, `1` the server could not be read, `2` the command was wrong or would have overwritten something.

## The generated command line tool

```sh
node news-cli/news.mjs --list
node news-cli/news.mjs news_pull --json '{"limit":5}'
node news-cli/news.mjs news_read --json '{"id":"abc"}'
node news-cli/news.mjs news_read --arg id=abc
echo '{"id":"abc"}' | node news-cli/news.mjs news_read --json -
node news-cli/news.mjs news_draft --schema
```

- Output is the text the tool returned, or JSON when it returns something else. `--raw` prints the whole MCP result.
- Exit `0` ok, `1` the tool failed and said why on stderr, `2` the command was wrong.
- It carries no state and no credentials. The server keeps whatever it already had.

**The guard.** A tool that is annotated `destructiveHint`, or named like a write, is refused unless `--yes` is passed:

```
$ node files-cli/files.mjs write_file --json '{"path":"note.txt","data":"hello"}'
The tool write_file is marked as changing things, so it was not called. Add --yes if that is what you want.
  [exit 2]
```

That is the whole safety story for the generated tool: it does not decide for you, and it does not let a script quietly delete something because a flag was missing.

## The generated SKILL.md

Front matter with a name and a description, a table of every tool with its arguments, the commands to call them, which tools change things, and what the skill does not do. It is written for a client that loads a folder of instructions rather than speaking MCP.

## What it gets right, and what it will not do

- At generation time it starts the server once and asks for its tool list. It calls no tool. Reading a server's tools cannot change anything on it.
- It writes exactly two files, into the directory you name. It refuses to replace an existing file unless `--force` is passed, and it writes nothing at all if the server cannot be read.
- A relative path in a server's arguments that exists at generation time is written out as an absolute path, so the generated tool works from any directory. Anything else is left exactly as it was, rather than guessed at.
- It does not support a remote (HTTP) server: the generated tool starts the server itself, and a URL cannot be started. It says so instead of writing something that will not work.
- It does not put the tool definitions in your context. That is the point: the generated tool and the skill live on disk, and the agent reads one line of them at a time.
- It does not verify that a tool is safe to call. It knows only what the server declares and what the name implies.

## Tested, and not tested

`node servers/mcp2cli/test/spec.mjs` runs 37 checks against the committed bundle over stdio: both protocol eras, `server/discover`, version fallback, bad params, unknown tools and methods, parse errors, notifications, and real calls to both tools - including that `--dry-run` leaves nothing on disk and that a second generate refuses to overwrite.

`node servers/mcp2cli/test/fixtures.mjs` runs 48 checks against a real fixture server, through the generated tool: JSON arguments, `--arg`, stdin, the destructive guard (and a call log that proves a refused tool never reached the server), a failing tool, unknown tools, invalid JSON, exit codes, `--force`, `--dry-run`, a Codex TOML config, and the generated tool running from another directory.

The official MCP TypeScript SDK client connects to `mcp2cli`, lists its two tools and calls `cli_inspect` against a real server: it answered with that server's seven tools.

Not tested: a real skill-loading client (Claude Skills, for instance) actually loading the generated `SKILL.md`; a Windows machine with a `.cmd` server (the code passes `shell` for that case, and no test has run it); and a remote HTTP server, which is refused by design rather than supported.

## A real session

[docs/transcripts/mcp2cli.txt](../../docs/transcripts/mcp2cli.txt) is a captured run: reading two servers from this repository, generating a tool, calling it, being refused, and being told what it cannot do. [The same session as a picture](../../docs/images/mcp2cli-session.png).
