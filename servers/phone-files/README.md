# Phone Files MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration:** it works inside your home directory by default, and `--root` narrows or widens that.

One file, `files-mcp.mjs`. Copy it anywhere and run it.

On a phone this is what gives an agent hands on disk: the terminal home, and `/sdcard` if you point `--root` at it. On a laptop it is the same tools over your own folders.

![A real session with phone-files](../../docs/images/phone-files-session.png)


## Run it

```sh
node files-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout.

Settings, all optional:

```sh
node files-mcp.mjs --root /path/to/folder --root /another/one --state ~/.phone-files
```

`--root` can be repeated; every path the server touches must sit inside one of them, and the default is your home directory. `--state` moves the write records; `PHONE_FILES_STATE` works too.

## Add it to an agent

```json
{
  "mcpServers": {
    "phone-files": {
      "command": "node",
      "args": ["/absolute/path/to/files-mcp.mjs", "--root", "/home/me"]
    }
  }
}
```

## Try it in a minute

```
Save a note called plan.txt in my home folder saying "Ship the servers", then read it back.
```

What comes back, from `docs/transcripts/phone-files.txt`:

```
write_file {"path":"~/plan.txt","data":"Ship the servers.\n"}
  -> {"path":"/home/you/plan.txt","size":18,"replaced":false,"verified":true}

read_file {"path":"~/plan.txt"}
  -> {"size":18,"integrity":"ok","content":"Ship the servers.\n"}

write_file {"path":"~/plan.txt","data":"Something else"}
  -> ERROR: A file already exists at /home/you/plan.txt (18 bytes).
     Pass overwrite:true to replace it, or append:true to add to it
```

## The tools

| Tool | What it does |
| --- | --- |
| `list_files` | List a folder, optionally recursive, up to 2000 entries, with name, path, whether it is a directory, size and modification time. |
| `read_file` | Read a text file, or a binary one as base64, with its size, modification time and an `integrity` verdict. |
| `write_file` | Write or append text or base64, creating parent folders. **It will not replace an existing file unless you pass `overwrite: true`.** |
| `file_info` | Size, modification time, type, and the last write this server made to it. |

## Safety rules

- **A write never silently replaces a file.** An existing file is refused with a sentence that says to pass `overwrite: true` or `append: true`. An accidental overwrite is the one mistake a file tool cannot undo.
- **A write that did not finish is not presented as a whole file.** Every write records its intent before it starts and its completion after, so `read_file` reports `integrity`: `ok` (matches the last write this server made), `incomplete` (a write did not finish, so it may be truncated), `mismatch` (changed since that write), or `unrecorded` (this server never wrote it, which is normal for your own files).
- **Nothing outside the roots.** A path containing `..` is refused, and so is any path that resolves outside the `--root` folders. The refusal names the roots it may touch.
- Reads are capped: 512 KB for text, 128 KB for base64, so a huge file cannot flood a conversation.

## What is tested, and what is not

24 automated checks run the real server as a child process over stdio, with `--root` pointed at a scratch folder: a new file written with its parents created, an existing file refused without `overwrite`, `overwrite: true` replacing it, `append`, reading back, `integrity` reporting `ok`, a file truncated behind the server's back flagged as `mismatch`, a write record left mid-write flagged as `incomplete` after a restart, a file it never wrote reported as `unrecorded`, a `..` path refused, a path outside the roots refused for both reads and writes with nothing written, a missing file, a directory read as a file, recursive listing, `file_info`, unicode names and content, and a base64 round trip.

Not tested: symlinks. The root check resolves the path as written, so a symlink inside a root that points outside it is not caught. If that matters to you, do not put symlinks in a folder you give this server.

## Which clients this was exercised with

- **The official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), over stdio: connect, `tools/list`, and real `tools/call` runs. That is the same client library most desktop and editor clients use.
- **A raw JSON-RPC client** of my own, over stdio, which is how the protocol-level checks below are run.
- **AntiGem**, as a custom stdio MCP server (see `docs/install-antigem.md`).

Not exercised: Claude Desktop, Codex, Cursor and Antigravity on a real machine. They all take the same stdio command, and the handshake, tool list and result shape are verified against the specification and the SDK, but I have not clicked through their install screens. The install guides in `docs/` say so where it matters.
