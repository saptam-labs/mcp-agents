---
name: article-pipeline
description: Finds a fresh same-day technology story, checks it, writes it in Saptam's voice, and saves it as a WordPress draft. Use when writing, drafting or publishing a tech news article for a WordPress news site.
---

# Article pipeline

A tech news article for a news site, from a story that broke today to a draft on the site. The site's address is never written into this repository: the run takes it as an argument. The writing rules are not negotiable and not summarised here: read `references/writing-rules.md` before writing a word, and follow `references/pipeline.md` for the run.

## Before you start

You need two MCP servers connected: **news-studio** (feeds, ranking, drafts) and **wp-drafts** (WordPress drafts). Check with `news_queue` and `wp_status`. If either fails, stop and say which one is missing. Do not write an article into a chat instead; the pipeline exists so the work survives.

## The run, in one screen

1. **Hunt for one slot, not for the day.** Add sources once with `news_sources`, then `news_pull`, then `news_brief`. The brief is the cheap start: no network, just the queue as it stands.
2. **Freshness is the first filter.** The story must have broken today, checked against the source's own publish time, not a date. An item with no clock time is not fresh enough on its own. If today's tech is empty, the order is: Reddit or X post with a named source and a verified same-day timestamp, then gaming, then an older story inside the 36-hour cap with the real time stated in the body.
3. **Check it will be read.** Search interest, big names, an India angle where one exists. Skip business and stock-market topics entirely, whatever the traffic looks like.
4. **No overlap, checked against the site itself.** Before you write anything, run the site check with a few words of the subject:

   ```
   node skills/article-pipeline/scripts/site-check.mjs "OpenAI cuts API prices"
   ```

   It reads only public pages, the post feed and the site's own search, so it needs no credentials and changes nothing on the site. Exit 1 means the site already covers the story: **do not draft it.** Say which post matched, then find an angle the site has not covered or pick a different story. Exit 2 means the check could not be made; a check that did not happen is not a pass, so stop and say the subject is unchecked.
5. **Two sources, or no article.** Open the source with `news_read`, then find a second, independent report of the same story and open that too. Two posts republishing one wire story are one source. The draft's header records both:

   ```
   Sources: first-source.example; second-source.example
   Second source added: what the second report carried that the first did not
   ```

   If you cannot find a second source, you do not have an article. Mark the item skipped and say why.
6. **Write it.** Plain-news headline, sentence case, no trailing attribution tail. Around 500 words, UK English, short paragraphs, meaningful subheadings, the event time in IST first with the local time in brackets, no links anywhere in the body, and a closing section titled **The bottom line**. The title goes in the title field and is never repeated in the body.
7. **Check it mechanically.** Run `node skills/article-pipeline/test/check-article.mjs <draft.txt>`. It fails a draft with links, hashtags, a repeated headline, a missing bottom line, a word count out of range, a missing IST-first time, fewer than two sources in the header, an empty "Second source added" line, or anything other than exactly six H2 sections. Six is the house shape, not a suggestion: five sections is a failed draft. Fix and re-run until it passes.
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

## The detector is not automated, on purpose

The AI-detector gate stays with us, and this skill does not pretend otherwise. The detector needs a browser, and a remote session has none, so the pipeline ends by handing the text back rather than by scoring it.

The handoff, in order:

1. The skill stops after `wp_create_draft` and `news_mark`, with the draft's WordPress edit link.
2. It says plainly: drafted, not scored, not published.
3. We open the draft on a machine with a browser, run it through the detector, and only a person who has seen the score decides what happens next.

A draft that has passed every mechanical check in this file is still an unscored draft. Do not describe it as ready to publish.

## When something is ambiguous

Ask, and keep the draft. The rules in `references/writing-rules.md` carry the dates and the reasons; where two of them conflict, the later one wins and the file says which. If a case is not covered, the safe answer is the stricter reading, plus a note to him saying what you chose and why.
