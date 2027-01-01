# Install the servers and the skills in Antigravity

Antigravity is the client this repository documents first: it is the one in use here, so every step below is written out in full. Nothing in the repository depends on it. The same servers and the same skills work in Claude Code, Codex, Cursor, the AntiGem app, or anything else that can start a stdio server and read a skills folder.

## The one line

Every server starts with one command, from anywhere, with no clone and no path to type:

```sh
npx -y github:saptam-labs/mcp-agents news-studio
```

That is the whole install. Node 18 or newer is the only requirement, and npm fetches the repository itself, so there is no package to publish, no account, and nothing to keep up to date.

Swap the last word for any server:

| Server | Command |
| --- | --- |
| News Studio | `npx -y github:saptam-labs/mcp-agents news-studio` |
| YouTube Studio | `npx -y github:saptam-labs/mcp-agents youtube-studio` |
| JSON Tools | `npx -y github:saptam-labs/mcp-agents json-tools` |
| Feed Reader | `npx -y github:saptam-labs/mcp-agents feed-reader` |
| WordPress Drafts | `npx -y github:saptam-labs/mcp-agents wp-drafts` |
| mcp-bootaudit | `npx -y github:saptam-labs/mcp-agents mcp-bootaudit` |

Run it with no server name to see that list again.

## 1. Check you have Node

```sh
node --version
```

You need 18 or newer. If the command is not found, install Node from nodejs.org and open a new terminal.

## 2. Connect a server

Antigravity keeps its MCP servers in `~/.gemini/config/mcp_config.json`. Three ways in, and the command is the same in all of them.

**From a terminal**, with the Antigravity CLI. The `--` stops `agy` reading `-y` as its own flag:

```sh
agy mcp add news-studio -- npx -y github:saptam-labs/mcp-agents news-studio
agy mcp add wp-drafts  -- npx -y github:saptam-labs/mcp-agents wp-drafts
agy mcp add feed-reader -- npx -y github:saptam-labs/mcp-agents feed-reader
agy mcp add json-tools -- npx -y github:saptam-labs/mcp-agents json-tools
agy mcp add mcp-bootaudit -- npx -y github:saptam-labs/mcp-agents mcp-bootaudit
agy mcp list
```

**By editing the file**: open `~/.gemini/config/mcp_config.json` and add one entry per server:

```json
{
  "mcpServers": {
    "news-studio": {
      "command": "npx",
      "args": ["-y", "github:saptam-labs/mcp-agents", "news-studio"]
    }
  }
}
```

**In the Antigravity App**: Plugins > Installed > MCP Servers, then **Copy Config File Path** in the MCP Servers header, and add the same entry to that file. The **+ Custom** button in that panel is for remote servers only: it asks for an `https://` address, not a command, so a stdio server is added through the file.

Restart the server from the same panel after an edit, and check the status dot: connected means it started.

## 3. Conversations that run in a remote VM

This is the case that catches people, so it is stated plainly.

Antigravity Remote Agents run the conversation in an isolated, Google-managed cloud machine, not on your own. That machine never reads your local `~/.gemini/config/mcp_config.json`, so **no local command can reach it, and that includes the `npx` line above.** Google's own documentation lists "MCP servers, plugins, and agent skills installed only on your local machine" as unavailable in remote agent sessions, and a Google staff answer on the Antigravity forum says the same: remote agents do not read the local config, and a custom MCP server has to run in a Local project session instead.

What this means in practice:

- **Local session** (the App in a Local project, the IDE, or the CLI): everything above works, including the one line.
- **Remote Agent session**: only Marketplace plugins are mounted. There is currently no paste, no path and no package that adds a custom MCP server to one. Publish the server as an Antigravity Marketplace plugin, or run that work in a Local session.
- **Skills** are the exception: a remote session does read `AGENTS.md`, repository skills and uploaded skills, so the skills in this repository can still travel with a remote project.

If you are unsure which kind of conversation you are in, ask the agent to print its working directory. A path under `/home/antigravity` or any cloud home means it is a Remote Agent.

## 4. Install the skills

Antigravity reads a skill from a folder containing `SKILL.md`. Two places work:

| Scope | Where | What it means |
| --- | --- | --- |
| Every workspace on this machine | `~/.gemini/config/skills/<skill-name>/` | Available in the App, IDE and CLI |
| One project only | `<workspace>/.agents/skills/<skill-name>/` | Travels with that folder, and can be committed |

```sh
git clone --depth 1 https://github.com/saptam-labs/mcp-agents /tmp/mcp-agents
mkdir -p ~/.gemini/config/skills
cp -r /tmp/mcp-agents/skills/article-pipeline ~/.gemini/config/skills/
cp -r /tmp/mcp-agents/skills/exam-material ~/.gemini/config/skills/
cp -r /tmp/mcp-agents/skills/research ~/.gemini/config/skills/
```

The servers install in one line; the skills are folders, so they still need those four lines once. Open Antigravity afterwards and type `/article-pipeline`, `/exam-material` or `/research`.

## 5. Check it worked

Ask the agent:

> Which tools do you have from news-studio?

You should see the seven News Studio tools. If it says it has none, the status dot in the MCP Servers panel is the first thing to look at.

| Symptom | Cause |
| --- | --- |
| Server shows an error immediately | Node is older than 18, or there is no network for the first fetch |
| Works in the IDE, missing in a cloud conversation | That conversation is a Remote Agent; see section 3 |
| Tools appear but every call fails | The server started and then exited; run the same command in a terminal to see its stderr |
