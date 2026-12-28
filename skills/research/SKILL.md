---
name: research
description: Watches feeds, reports only what is new since last time, and answers from sources it can name. Use when researching a topic, tracking sources, or catching up on what changed.
---

# Research

Reading sources without re-reading them, and answering with the source named. The mechanics are in `references/workflow.md`.

## The shape of a research answer

1. **What is new**, not what is there. If the answer is a repeat of last week's, say so instead of padding it.
2. **Each claim carries its source**: the publication, the date, and the link. A claim you cannot source is marked as your inference, in those words.
3. **What changed since the last check**, when this is a repeat visit to a topic.
4. **What you could not establish**, listed, rather than smoothed over.

## Tools, and when each one is right

- `check_feed` when you want only what is new since the last check: it remembers what it has already reported, so a repeated run is short instead of the same twenty items.
- `fetch_feed` when you want the feed as it stands, including what you have already seen.
- `list_feeds` to see what is being watched before adding another source.
- `json_query` when a source returns JSON: ask for the one field you need instead of pasting the whole document into the conversation.

## Rules

- **Do not add a source without saying so.** A watch list that grows silently is a watch list nobody trusts.
- **Freshness is stated, not implied.** If a source is three days old, say three days old.
- **One bad feed does not stop the run.** The fetch reports which sources failed and why; carry that into the answer rather than dropping it.
- **Never present a summary of a summary.** Open the thing you are citing.
- **No links in an article.** If the research is feeding the article pipeline, the links stay in the research notes: the article rules forbid them in the body.
