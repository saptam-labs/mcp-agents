# WordPress Drafts MCP server

**Needs Node 18 or newer, and one thing you already have: your WordPress site.** No npm install, no build step. It keeps its state in `~/.wp-drafts`, and the only setup is telling it your site and an application password, once.

One file, `wp-mcp.mjs`. Copy it anywhere and run it.

![A real session with wp-drafts](../../docs/images/wp-drafts-session.png)


## Run it

```sh
npx -y github:saptam-labs/mcp-agents wp-drafts
```

Nothing to clone: that fetches this repository and starts this server. It prints nothing and waits, which is the server listening on stdin; send it one request to see the tools:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx -y github:saptam-labs/mcp-agents wp-drafts
```

With the file on your disk, from this folder:

```sh
node wp-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout. Optional: `--state /path/to/a/folder`, or `WP_DRAFTS_STATE`.

## Add it to an agent

```json
{
  "mcpServers": {
    "wp-drafts": {
      "command": "node",
      "args": ["/absolute/path/to/wp-mcp.mjs"]
    }
  }
}
```

## Setup, once

1. In WordPress: **Users → Profile → Application Passwords**, create one named after the machine you will run this on. Copy the password it shows, spaces and all.
2. Save it to a file only you can read:

```sh
printf '%s' 'the password wordpress gave you' > ~/.wp-app-password && chmod 600 ~/.wp-app-password
```

3. Ask your agent to run `wp_setup` with `site_url`, `username` and `app_password_file` pointing at that file.

The password file is read on every request, so the password itself is never written into this server's state. You can rotate it without running setup again.

## Try it in a minute

After the one-time setup below:

```
Turn ~/news-drafts/2026-12-27-late-winner.txt into a draft on my site, then show me the drafts.
```

What comes back, from the run in the test suite:

```
wp_create_draft {"draft_path":"~/news-drafts/2026-12-27-late-winner.txt"}
  -> {"created":true,"verified":true,"id":104,"status":"draft",
      "title":"Late winner sends the derby wild","edit_link":"https://.../wp-admin/post.php?post=104&action=edit"}

wp_list_drafts {"limit":10}
  -> {"count":1,"drafts":[{"id":104,"status":"draft",...}]}
```

## The tools

| Tool | What it does |
| --- | --- |
| `wp_setup` | Store the site URL, username and where the application password lives. It also accepts `app_password` directly, and warns you if you do. |
| `wp_status` | Whether the site answers, who the credentials belong to, and what that account is allowed to do. |
| `wp_create_draft` | Take a plain-text draft file, create it on the site as a **draft**, and read it back to confirm. |
| `wp_list_drafts` | The drafts already waiting on the site, newest first, with edit links. |
| `wp_forget` | Remove the stored site URL, username and password path. |

## The draft file it reads

A plain-text draft, which is what the News Studio server writes:

```
NEWS STUDIO DRAFT

Headline: Late winner sends the derby wild
Source: ...
Tags: football, derby
...
------------------------------------------------------------

## The moment

He hit it first time.
```

`Headline:` becomes the title, `##` sections become `h2`, `- ` lines become a list, `Tags:` are matched or created, and `Notes:` never leaves your machine. A file that does not look like this is refused with a sentence rather than posted.

## Safety rules

- **It cannot publish.** The only status this server ever sends is `draft`, and after creating a post it reads it back and refuses to report success unless the site says `draft`.
- **A duplicate slug creates nothing.** If a post with that slug already exists it says so and gives you the edit link.
- **A create that is not answered is reported as unknown, never as a failure.** Three outcomes, and the wording matters because a wrong one makes you create the post twice: created and read back as a draft; created but the read-back failed, with the edit link and "do not create it again"; or the create request never came back, with the draft list link and an instruction to look for that slug first. Nothing is retried automatically.
- The state file is written with owner-only permissions, and a password passed as an argument is stored in it, which the reply warns you about.

## What is tested, and what is not

34 automated checks run the real server as a child process over stdio, against a mock WordPress REST API with Basic auth enforced, in four behaviours: normal, a tag that cannot be created, a create that never answers, and a read-back that never answers. Covered: status before setup, setup from a password file, the password never appearing in the state file, the state file being owner-only, status and capabilities, create and read-back, the headline becoming the title, the body becoming HTML, `none yet` being skipped, the duplicate refusal with its edit link, a file that is not a draft, a missing file, a failed tag reported without losing the draft, all three create outcomes, listing, forgetting, and sentences for a bad URL, a missing password, an unknown tool and a listing with no credentials.

Not tested: a real WordPress install. There was no PHP on the test machine, so the mock follows the documented REST endpoints (`/users/me`, `/posts` with slug and status filters, `POST /posts`, `/posts/<id>`, `/tags`) and Basic auth. A host that switches application passwords off, or a security plugin that blocks the REST API, will show up as a clear 401 or 404 rather than a wrong draft.

## Which clients this was exercised with

- **The official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), over stdio: connect, `tools/list`, and real `tools/call` runs. That is the same client library most desktop and editor clients use.
- **A raw JSON-RPC client** of my own, over stdio, which is how the protocol-level checks below are run.
- **AntiGem**, as a custom stdio MCP server (see `docs/install-antigem.md`).

Not exercised: Claude Desktop, Codex, Cursor and Antigravity on a real machine. They all take the same stdio command, and the handshake, tool list and result shape are verified against the specification and the SDK, but I have not clicked through their install screens. The install guides in `docs/` say so where it matters.
