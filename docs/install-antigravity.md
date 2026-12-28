# Install the servers and the skills in Antigravity

Antigravity is the client this repository documents first: it is the one he uses, so it is the one where every step below has been written out in full. Nothing in the repository depends on it. The same servers and the same skills work in Claude Code, Codex, Cursor, the AntiGem app, or anything else that can start a stdio server and read a skills folder.

Two things get installed: the **skills** (plain folders of instructions) and the **servers** (one file each, started by Antigravity). You can install either on its own, but the article skill needs news-studio and wp-drafts.

## 1. Check you have Node

```sh
node --version
```

You need 18 or newer. If the command is not found, install Node from nodejs.org and open a new terminal.

## 2. Get the files

Clone the repository, or download it as a ZIP and unpack it:

```sh
git clone https://github.com/saptam-labs/mcp-agents
```

Everything below assumes the folder is at `~/mcp-agents`. Use the real path on your machine; the one thing that breaks most installs is a relative path.

## 3. Install the skills

Antigravity reads a skill from a folder containing `SKILL.md`. Two places work:

| Scope | Where | What it means |
| --- | --- | --- |
| Every workspace on this machine | `~/.gemini/config/skills/<skill-name>/` | The skill is available in the Antigravity App, IDE and CLI |
| One project only | `<workspace>/.agents/skills/<skill-name>/` | The skill travels with that folder, and can be committed |

```sh
mkdir -p ~/.gemini/config/skills
cp -r ~/mcp-agents/skills/article-pipeline ~/.gemini/config/skills/
cp -r ~/mcp-agents/skills/exam-material ~/.gemini/config/skills/
cp -r ~/mcp-agents/skills/research ~/.gemini/config/skills/
```

Check the shape, because Antigravity reads `skills/` one level deep:

```
~/.gemini/config/skills/
  article-pipeline/
    SKILL.md
    references/writing-rules.md
    references/pipeline.md
    test/check-article.mjs
```

Open Antigravity. Each skill's name and description is read on every turn, and the full `SKILL.md` is loaded when a task matches or when you type the command:

```
/article-pipeline
/exam-material
/research
```

If the slash command does not appear, the folder is one level too deep or the `SKILL.md` is missing its front matter. That is the first thing to check.

## 4. Connect the servers

Antigravity keeps its MCP servers in `~/.gemini/config/mcp_config.json`. There are three ways in, and the first is the easiest.

**From the app**: Plugins → Installed → MCP Servers → **Add MCP Server (+)** → **+ Custom**, then give it the command and arguments below.

**From a terminal**, with the Antigravity CLI:

```sh
agy mcp add news-studio node /Users/you/mcp-agents/servers/news-studio/news-mcp.mjs
agy mcp add wp-drafts  node /Users/you/mcp-agents/servers/wp-drafts/wp-mcp.mjs
agy mcp add feed-reader node /Users/you/mcp-agents/servers/feed-reader/feed-mcp.mjs
agy mcp add json-tools  node /Users/you/mcp-agents/servers/json-tools/json-mcp.mjs
agy mcp add mcp-bootaudit node /Users/you/mcp-agents/servers/mcp-bootaudit/mcp-bootaudit.mjs
agy mcp list
```

**By editing the file**: open `~/.gemini/config/mcp_config.json` and add an entry per server, with the absolute path to the file:

```json
{
  "mcpServers": {
    "news-studio": {
      "command": "node",
      "args": ["/Users/you/mcp-agents/servers/news-studio/news-mcp.mjs"]
    }
  }
}
```

A workspace can have its own `.agents/mcp_config.json`, which applies only inside that folder. If a project config does not load, check that the workspace is trusted: repository-level MCP configs stay blocked in Restricted Mode.

## 5. Check it worked

In the prompt panel, type `/mcp`. You should see each server with a status: a tick means connected, `initializing...` means it is starting, a cross means it failed. Then ask for a tool by name:

```
Use news_sources to list the feeds, then news_pull.
```

You should see the tool call and its result. If a server shows a cross, the path is wrong, or `node` is not on the PATH Antigravity uses; put the full path to node in `command` instead of `node`.

## 6. The article pipeline, end to end

1. `news_sources` to add your feeds once, with a weight.
2. `/article-pipeline` to load the skill, then ask it for one article.
3. The skill pulls, briefs, picks a same-day story, reads it, drafts it, and runs the checker on the draft.
4. `wp_setup` once with the site URL, a username and an application password, stored as a file path. After that the skill can create the WordPress draft.
5. You read the draft, run the detector, and decide about publishing.

## What is proven, and what is not

- **Proven**: the pipeline mechanics, headlessly, against a real feed and a real page, including the draft file and the rule checker. See [skills/article-pipeline/test/README.md](../../skills/article-pipeline/test/README.md).
- **Not proven**: that Antigravity loads these skills and runs them as documented. Nobody has run that here. It is one manual test, and it is the first thing to do on Friday.
- **Not proven**: that WordPress publishing works end to end. The draft path is tested without a site; the live path needs your credentials.

## If it does not work

| What you see | What it means |
| --- | --- |
| `/article-pipeline` does nothing | The skill folder is one level too deep, or `SKILL.md` has no front matter. It must sit directly inside `skills/`. |
| A server shows a cross in `/mcp` | The path is wrong, or `node` is not on the PATH Antigravity uses. Use the absolute path to both. |
| The tools are there but the skill says a server is missing | The skill checks for its tools first; run `/mcp` and confirm the server is connected, then ask again. |
| A project `.agents/mcp_config.json` is ignored | The workspace is not trusted, so repository-level MCP configs stay blocked. |
| Everything works but the draft is empty | The skill writes the draft through `news_draft`, which needs a state directory it can write to. Check the server's own error message; it names the path. |
