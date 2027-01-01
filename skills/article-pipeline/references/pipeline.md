# The run, step by step

Tool names are the ones the servers expose. If a tool is missing, the server is not connected: say so and stop.

## 1. Sources, once

```
news_sources { "action": "list" }
```

Add the ones that are not there yet, with a weight. A higher weight lifts a source in the ranking; the default is 1. Good starting set for tech: a general tech feed, a security feed, an Indian tech feed, and the company blogs that break their own news.

```
news_sources { "action": "add", "name": "example", "url": "https://example.com/feed", "weight": 2 }
```

## 2. Pull, then read the brief

```
news_pull { "limit": 40 }
news_brief { "count": 12 }
```

`news_pull` fetches every source, drops what has already been seen, and stores what is new with an age in minutes. One dead feed does not stop the others; it comes back in `sources_failed`. `news_brief` is free: no network, just the queue as it stands, freshest first.

Scoring is `weight / (1 + age_hours)^1.5`, and nothing older than 36 hours enters the queue. A six-hour-old item at weight 1 scores about 0.06 against 1.0 for a fresh one, so freshness dominates.

## 3. Choose one item

Apply the freshness and topic rules from `references/writing-rules.md`, then the traffic judgement. Pick one. Do not queue five and write none.

## 4. Read it

```
news_read { "id": "<id>", "max_chars": 12000 }
```

Returns the page's readable text, title, HTTP status and character count, and marks the item read. Everything the article asserts comes from this text or from a primary source you open yourself. If the read fails with a 404 or a 500, the item is dead: mark it skipped and pick another.

## 5. Check the site before you write a word

```
node skills/article-pipeline/scripts/site-check.mjs "<a few words of the subject>"
node skills/article-pipeline/scripts/site-check.mjs --file draft.txt
```

Set `ARTICLE_SITE` if the site is not the one the script defaults to. Public pages only: the post feed and the site search, no credentials, nothing written. Exit 1 means the story is already on the site, and the result names the post, its link, its date and the words the two headlines share. That is a refusal, not a warning: find an angle the site has not covered, or pick a different story. Exit 2 means the site could not be checked, and an unchecked subject is not a clear one.

## 6. Two sources

Open the first source with `news_read`, then open a second, independent report of the same story. Republished wire copy is not a second source. Both go in the draft header as `Sources:` with two different domains, and the line `Second source added:` says in one sentence what the second report carried that the first did not. No second source, no draft.

## 7. Write the draft

Write the article to a file first, in the plain-text shape `news_draft` expects: a labelled header (headline, source, link, tags, dates, notes) and then the body. The body is the article: no title repeated, no links, no hashtags, subheadings where they help, and a closing section titled "The bottom line".

## 8. Check it before it goes anywhere

```
node skills/article-pipeline/test/check-article.mjs path/to/draft.txt
```

Exit 0 means the mechanical rules pass. Anything else prints each failure with the line it came from. The checker cannot judge voice, angle or truth; those are yours.

## 7. Save it, then publish it as a draft

```
news_draft { "id": "<id>", "headline": "...", "body": "...", "tags": ["..."], "notes": "..." }
wp_status {}
wp_create_draft { "title": "...", "body": "...", "tags": ["..."] }
```

`news_draft` writes the file into the news-studio state directory and marks the item drafted. `wp_create_draft` sends status `draft` only, reads the post back, and reports the draft list link. If the create is unanswered, it says unknown and gives you the list link: check the list before creating again, because a second post is worse than a missing one.

## 8. Close the item

```
news_mark { "id": "<id>", "status": "published" }
```

`published` here means "it went to the site as a draft and a person has it". `skipped` means it was not usable. Either way the next run knows.

## What the run leaves behind

- The draft file, which is the article of record.
- The queue, so an unattended run resumes instead of starting over.
- A WordPress draft, confirmed by reading it back.
- Nothing published live, and no link anywhere in the body.
