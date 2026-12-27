---
name: JSON Tools
description: Look at one field or the shape of a JSON document instead of pasting the whole thing.
---

# Working with JSON on a phone

- `json_shape {text}`: keys and types, array lengths, a sample element. Do this first on an unknown payload.
- `json_query {text, path}`: one value. `items[0].name`, `config.retries`, `errors[3].message`.
- `json_validate {text}`: is it valid, and where the parse failed if not.

## Why it matters

An API response of 200 KB pasted into a chat costs context you need for the actual work. Shape first, then query the two fields you need.

## Limits and habits

1. `text` must be the JSON itself, not a URL. Fetch the document with the Webpage Reader plugin or the site's own tool first.
2. Results are capped at 20000 characters and say so with `truncated: true`. Query deeper rather than raising the cap.
3. Array indexes are numbers; quoted keys work for keys that contain dots: `["weird.key"]`.
4. Paths are case-sensitive, exactly like the document.
