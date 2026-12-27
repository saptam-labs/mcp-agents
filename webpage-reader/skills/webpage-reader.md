---
name: webpage-reader
description: Read a web page as plain text with the fetch_page_text tool, without opening it in AntiGem's browser.
---

# Reading a web page as text

Use `fetch_page_text` when you need the words of a page, not its layout: an article to summarise, a changelog, a docs page, a release note.

## How to call it

```json
{"url": "https://example.com/some-article", "max_chars": 12000}
```

The result is JSON with `url` (after redirects), `status`, `ok`, `content_type`, `title`, `chars` (length before truncation), `truncated` and `text`.

## When it works well

- Server-rendered pages: news articles, blogs, documentation, GitHub READMEs.
- Any page where you only need the main text and do not need to click anything.

## When it does not

- Pages that render entirely in the browser (many dashboards and single-page apps): the text comes back nearly empty. Open the page in AntiGem's browser and use the browser tools instead.
- Pages behind a login or a paywall: the fetch does not carry your browser cookies, so you get the logged-out or blocked version.
- PDFs and other binaries: the text is not extracted, you get the raw bytes as text.

## Encodings and content types

- The page is decoded with its own character set, from the header or a `<meta charset>` tag, so a windows-1252 page does not come back as mojibake.
- A PDF, image, audio or video is refused with a sentence rather than returned as garbage.
- A page that returns almost no text gets a `warning` field: it probably builds its content in the browser, so use AntiGem's browser tools instead.

## Limits

- 25 second timeout per request.
- 20000 characters by default, 60000 maximum, so long pages need a second call or a narrower source.
- One URL per call. For several links, call it once per link.
