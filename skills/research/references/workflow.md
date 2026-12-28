# The workflow

## First run on a topic

```
list_feeds {}
fetch_feed { "url": "https://example.com/feed", "limit": 20 }
```

`fetch_feed` parses RSS 2.0, RSS 1.0 (RDF) and Atom, resolves relative links against the feed, drops duplicates inside one feed, and stops a hanging feed at 15 seconds. It returns items with title, link, date and summary.

Read the items that matter properly. A feed summary is a pointer, not a source: open the page before you cite anything from it.

## Repeat runs

```
check_feed { "url": "https://example.com/feed" }
```

`check_feed` remembers what it has already reported and returns only what is new. That is the whole point: a daily run over ten sources should be short, not a wall of things you have read already. If it returns nothing, the honest answer is "nothing new since the last check", with the time of the last check.

## Adding a source

```
fetch_feed { "url": "https://new.example.com/feed" }
check_feed { "url": "https://new.example.com/feed" }
```

Check it works before you add it to a list, and say when you have added one.

## Working with a source that returns JSON

```
json_validate { "text": "<the document>" }
json_shape { "text": "<the document>" }
json_query { "text": "<the document>", "path": "data.items[0].title" }
```

Ask for the field, not the document. `json_shape` tells you what the paths are before you guess one.

## Writing the answer

- Lead with what is new, with dates.
- One line per claim, with the source named and the link kept in the notes.
- Say what you could not establish.
- If this is feeding the article pipeline, hand over the facts and the links; the article body carries no links.
