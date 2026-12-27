---
name: News Studio
description: The news workflow end to end on the phone: pull sources, rank by freshness, read one item, draft it to a file, mark what was handled.
---

# Running the news studio

Seven tools, one loop. Every step leaves state on the phone, so a run that stops halfway resumes where it stopped.

## The loop

1. **`news_sources`** once, to set up: `{action:"add", url:"https://example.com/feed.xml", name:"Example", weight:1}`. A higher weight lifts that source in the ranking. `{action:"list"}` shows what is configured.
2. **`news_pull`** at the start of a run. It fetches every source, keeps only items it has never seen, and returns the freshest ranked by age and source weight, with `age_minutes`. Failed sources come back in `sources_failed` with the reason; one dead feed does not stop the others.
3. **`news_brief`** when you want the queue without touching the network: the freshest items still in state `new`, with a one-line summary each.
4. **`news_read {id}`** on the item you choose. It returns the page as clean text and marks the item `read`. This is the fact pack: every claim in the draft must come from this text.
5. Write the article. Then **`news_draft {id, headline, body, tags, image_caption, notes}`** saves it as a plain-text file in `~/news-drafts/` and marks the item `drafted`. The file is readable in any text viewer on the phone: a labelled header block, a rule, then the body. The worker stores the draft, it does not write the prose.
6. **`news_mark {id, status:"skipped"}`** for items you decided against, and `published` once it is live. **`news_queue`** shows counts by state, which is how an unattended run knows what is left.

## House rules for the draft

- 460 to 560 words, six `##` sections, no links anywhere in the body, no markdown links in the text.
- Attribute every claim: the company's own release, the outlet that reported it, or the document. Say plainly which figures are the company's own and unverified.
- Anything you could not verify goes in `notes`, never in the body. `notes` sits in the header and is not published.
- Keep `##` before each section heading. In the .txt file it reads as `## What happened`, and it pastes into WordPress as a heading block.
- A caption for the image goes in `image_caption`, with its credit. If no image is chosen, leave it empty rather than inventing one.
- The headline goes in `headline` only. Do not repeat it as the first line of `body`.

## What this studio will not do

- It does not publish. There is no CMS connection and no credentials in the plugin.
- It does not run while AntiGem is closed. Alarms do not wake a stopped app, so "unattended" means the app is open and a run starts the loop; the state makes each run cheap and resumable.
- It does not verify facts for you. It gives you the text of the page and the age of the item, nothing more.

## Reading the numbers

- `score` falls as an item ages: `weight / (1 + age_hours)^1.5`. An item six hours old at weight 1 scores about 0.06; a fresh one scores 1. Use it to order, not as a quality judgement.
- `age_minutes` uses the feed's published date when it has one, otherwise the first time the studio saw the item.
- Items older than `max_age_hours` (default 36) are dropped at pull time and never enter the queue.
