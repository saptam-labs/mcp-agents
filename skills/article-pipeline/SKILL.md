---
name: article-pipeline
description: Finds a fresh same-day technology story, checks it, writes it in Saptam's voice, and saves it as a WordPress draft. Use when writing, drafting or publishing a tech news article for Business Upturn.
---

# Article pipeline

A tech news article for Business Upturn, from a story that broke today to a draft on the site. The writing rules are not negotiable and not summarised here: read `references/writing-rules.md` before writing a word, and follow `references/pipeline.md` for the run.

## Before you start

You need two MCP servers connected: **news-studio** (feeds, ranking, drafts) and **wp-drafts** (WordPress drafts). Check with `news_queue` and `wp_status`. If either fails, stop and say which one is missing. Do not write an article into a chat instead; the pipeline exists so the work survives.

## The run, in one screen

1. **Hunt for one slot, not for the day.** Add sources once with `news_sources`, then `news_pull`, then `news_brief`. The brief is the cheap start: no network, just the queue as it stands.
2. **Freshness is the first filter.** The story must have broken today, checked against the source's own publish time, not a date. An item with no clock time is not fresh enough on its own. If today's tech is empty, the order is: Reddit or X post with a named source and a verified same-day timestamp, then gaming, then an older story inside the 36-hour cap with the real time stated in the body.
3. **Check it will be read.** Search interest, big names, an India angle where one exists. Skip business and stock-market topics entirely, whatever the traffic looks like.
4. **No overlap.** Search the site for the same story before writing. If it is already there, pick a different angle or a different story.
5. **Read the source properly.** `news_read` gives you the page text, title, status and count, and marks the item read. Everything you assert must come from there or from a primary source you opened. Company claims, leaks and rumours are labelled as such.
6. **Write it.** Plain-news headline, sentence case, no trailing attribution tail. Around 500 words, UK English, short paragraphs, meaningful subheadings, the event time in IST first with the local time in brackets, no links anywhere in the body, and a closing section titled **The bottom line**. The title goes in the title field and is never repeated in the body.
7. **Check it mechanically.** Run `node skills/article-pipeline/test/check-article.mjs <draft.txt>`. It fails a draft with links, hashtags, a repeated headline, a missing bottom line, a word count out of range, or a missing IST-first time. Fix and re-run until it passes.
8. **Save the draft.** `news_draft` writes the plain-text file into the news-studio state directory and marks the item drafted. That file is the article of record.
9. **Publish as a draft, never live.** `wp_create_draft` sends it with status `draft` only, and reads it back to confirm it is still a draft. Publishing on the live site is a person's decision, not this skill's.
10. **Mark the item.** `news_mark` sets its state so the next run knows it was handled.

## What you must not do

- Never invent a quote, a source, a number or a date. If you cannot verify it, leave it out and say so.
- Never write from a single source without opening it. A headline is not a source.
- Never publish live, never schedule, never touch a post that already exists on the site.
- Never carry a link into the body, including an auto-linked domain. Image credits are plain text: creator, licence, source name.
- Never use an AI-generated image. Real photo, CC0, one per article, credited.
- Never fill a slot with old news to hit a count. Skipping is allowed; the admin is not.
- Never state a detector score you did not see. The under-20 rule is checked by a person on a real detector; if that has not happened, the article is not ready.

## When something is ambiguous

Ask, and keep the draft. The rules in `references/writing-rules.md` carry the dates and the reasons; where two of them conflict, the later one wins and the file says which. If a case is not covered, the safe answer is the stricter reading, plus a note to him saying what you chose and why.
