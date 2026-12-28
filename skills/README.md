# A skill pack for the MCP servers

Three skills that turn the servers in this repository into a workflow an agent can follow from the files alone. They are plain `SKILL.md` folders, the open Agent Skills format, so nothing here depends on one agent's API: Antigravity, Claude Code, Codex and anything else that reads a skills folder can use them.

| Skill | What it does | Servers it uses |
| --- | --- | --- |
| `article-pipeline` | Finds a fresh same-day tech story, checks it, drafts it in his voice, and publishes it as a WordPress draft | news-studio, wp-drafts |
| `exam-material` | Builds exam prep to a teacher's standard: revision notes, worked examples, then practice sets | none (files only) |
| `research` | Watches feeds, reports only what is new, and answers from sources it can name | feed-reader, json-tools |

## Install, Antigravity first

Antigravity reads skills from a folder. Pick one location:

| Scope | Where | When to use it |
| --- | --- | --- |
| One project | `<workspace>/.agents/skills/<skill-name>/SKILL.md` | You want it in one repo and shared with the team |
| Every project, this machine | `~/.gemini/config/skills/<skill-name>/SKILL.md` | You want it everywhere, in the App, the IDE and the CLI |

```sh
# personal, every workspace
mkdir -p ~/.gemini/config/skills
cp -r skills/article-pipeline ~/.gemini/config/skills/

# or one project
mkdir -p .agents/skills
cp -r skills/article-pipeline .agents/skills/
```

Antigravity reads each skill's name and description on every turn and loads the full `SKILL.md` only when a task matches, or when you type `/article-pipeline` in the prompt box. That is from Antigravity's own documentation, not from a test on a machine here.

The servers go in the same client. In Antigravity: **Plugins → Installed → MCP Servers → Add MCP Server (+)**, or edit `~/.gemini/config/mcp_config.json` directly, or from a terminal `agy mcp add news-studio node /absolute/path/to/news-mcp.mjs`. The skill assumes the servers are already there; if they are not, it says so and stops rather than inventing tool names.

## What is proven, and what is not

Proven, in this repository, by a run that happened:

- The article pipeline runs end to end through the servers: a real feed, a real item, a real draft file written by news-studio, and the draft checked against the mechanical rules by `skills/article-pipeline/test/check-article.mjs`. See [the proof](article-pipeline/test/README.md).
- The rule checker catches what it claims to catch: a draft with a link, a repeated headline, a missing bottom line, a wrong word count or a missing IST-first time fails, and a clean draft passes.

Not proven, and marked so wherever it matters:

- That Antigravity loads these skills and behaves as documented. Nobody has run that on a machine here; it needs one manual test.
- That a model following the skill writes in his voice well enough to pass the AI-detector rule. The checker cannot measure voice, and the detector is a human step.
- The WordPress side beyond draft creation: publishing on a live site needs his credentials and his call.

## Layout

```
skills/
  article-pipeline/
    SKILL.md                    the instructions an agent follows
    references/writing-rules.md  his rules, in his terms, with what is settled and what is not
    references/pipeline.md       the run, step by step, with the tool names
    test/check-article.mjs       the mechanical checks, runnable
    test/README.md               what the proof run did and did not show
  exam-material/
    SKILL.md
    references/standards.md      the standard he set, and the mistakes already made
  research/
    SKILL.md
    references/workflow.md
```
