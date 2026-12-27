---
name: Feed Reader
description: Watch RSS and Atom feeds on the phone and report only what is new since the last check.
---

# Watching feeds

- `fetch_feed {url}`: the feed as it stands now, with title, link, date and a short summary per item.
- `check_feed {url}`: only the items that were not in the previous check of the same URL. The first call reports everything it finds and says `first_run: true`.
- `list_feeds`: the feeds checked so far, with the last check time.

## How to use it well

1. For a new source, call `check_feed` once to establish the baseline, then call it again later for genuinely new items. `fetch_feed` never changes what counts as seen.
2. Read the summary first and fetch the full article with the Webpage Reader plugin only for the items that matter. That keeps the conversation small.
3. Dates come from the feed and are not normalised: some feeds use RFC 822, some ISO 8601. Compare them as text, do not assume a format.
4. A feed that returns HTTP 403 or an HTML page is usually not a feed URL. Find the feed link on the site first.

## What it understands

- RSS 2.0, RSS 1.0 (RDF) and Atom.
- Relative links are resolved against the feed address, so `href="/story"` comes back as a full URL.
- Duplicate items inside one feed are dropped by guid or link.
- Dates are passed through as the feed wrote them; they are not normalised.

## Limits

- 20 items by default, 100 maximum per call.
- Up to 300 remembered item ids per feed, 50 feeds in the list.
- No cookies, so a members-only feed returns its public version or an error.
