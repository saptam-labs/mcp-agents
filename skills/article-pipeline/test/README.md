# What this test proves

`node skills/article-pipeline/test/proof.mjs` runs the pipeline headlessly, through the real servers, and prints each step. A run on 28 December 2026:

```
1. source added: ok
2. pull: 10 new item(s)
3. brief: 5 item(s) in the queue
   chosen: Ask HN: What's your optimistic take on Software Engineering going forward?
4. read: 29607 chars, status 200
5. draft: written to 2026-12-28-testco-prices-its-new-laptop-to-be-noticed.txt
6. checker on the draft news-studio wrote: exit 0 (all mechanical rules pass)
7. wp_status with no credentials: not configured, as expected: Run wp_setup with site_url, username and app_password_file first.
8. item marked: ok
```

## What that proves

- The servers are reachable over stdio and the tool names in the skill are the real ones: `news_sources`, `news_pull`, `news_brief`, `news_read`, `news_draft`, `news_mark`, `wp_status`.
- A real feed is fetched, ranked and queued, and a real page is read (29,607 characters, HTTP 200).
- `news_draft` writes a plain-text draft into the news-studio state directory, and the checker reads that file and passes it.
- `wp_status` with no credentials fails with a sentence that says what to do, rather than pretending.
- The checker itself catches what it claims: `fixtures/broken-draft.txt` fails on length, links, hashtags, a title repeated in the body, a missing bottom line and a missing IST-first event time, each with a line number.

## What it does not prove

- **That a model writes a publishable article from this skill.** The body in step 5 is the fixture prose, not a written article. The checker measures shape, not voice, angle or truth.
- **That Antigravity loads the skill.** Nobody has run that here. It needs one manual test: copy the folder, open Antigravity, type `/article-pipeline`.
- **That WordPress publishing works.** No credentials were used and no post was created. `wp_create_draft` is written to send drafts only and read them back, and that path is covered by the wp-drafts test suite, not by this run.
- **That the AI-detector rule is met.** That needs a real detector and a person to read the score.

The fixtures are synthetic test data: a made-up company and a made-up laptop, written to exercise the checker. They are not articles and are not meant to read like one.
