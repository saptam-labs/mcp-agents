---
name: YouTube Studio
description: Run a YouTube channel from the phone with the YouTube Studio tools: overview, search, private uploads, metadata edits, thumbnails, scheduling, one-at-a-time deletion, and a channel audit.
---

# YouTube Studio

Manage one YouTube channel from the phone. Everything here uses the YouTube Data API, so nothing depends on the Studio page layout.

## Before anything else

Check `auth_status`. If it says not connected, read `setup.md` and walk the person through it once. Every other tool fails with a sentence until the channel is connected.

## Rules this plugin holds for you

- **Uploads are private, always.** `upload_video` refuses `public` and `unlisted`, and no tool can change a video's privacy. The person publishes.
- **Deletion needs the exact current title.** Read the title with `get_video`, pass it as `confirm_title`, and never guess it. One video per call; lists are refused.
- **Scheduling is the one thing that publishes on its own.** `schedule_publish` needs the exact title plus `confirm_publish: "yes-publish-at-this-time"`. Say out loud in your reply that YouTube will publish it at that minute. Do not offer scheduling unless the person asked for it.
- **Never retry an upload that may have landed.** If `upload_video` returns `uploaded: "unknown"`, or `privacy_verified: false`, do not upload again: open the studio link and look.

## The usual jobs

**Upload a Short**
1. `upload_video` with `path`, `title`, `description`, `tags`, `category_id: "17"` (Sports) and `thumbnail_path`.
2. If it returns `uploading: true`, call `upload_continue` until it returns `uploaded: true`. Each call resumes; nothing is sent twice.
3. Read the reply: `privacy_verified: true` means YouTube confirmed it is private. Give the person the studio link.

**Look at the channel**
- `channel_overview` for totals and the last uploads with views.
- `list_videos` with `query` to find one by words in the title.
- `get_video` for everything about one video.

**Fix a video**
- `update_video` changes title, description, tags, category or language and returns before and after. Show the person the before and after.
- `set_thumbnail` for a new thumbnail image.

**Find what to fix**
- `audit_channel` returns one issue and one fix per line, with the worst videos first. Offer the top three fixes, not all of them.

**Remove a video**
1. `get_video` to read the exact title.
2. `delete_video` with that title as `confirm_title`.
3. Report the id and title that came back.

## Writing that actually helps a football channel

- Title: the search term first, under 70 characters. "Last-minute winner vs Mohun Bagan | 90+3" beats "Crazy finish!!!".
- Description: first line sells it in one sentence, then what happens, then one link.
- Tags: 8 to 12, no repeats, team and player names plus the words in the title.
- Thumbnail: a frame with the ball and a face, not a wide shot.

## Quota, in practice

Uploads have their own bucket of 100 a day. Searches over the channel's own uploads cost almost nothing. Reads are 1 unit each, an edit 50, a thumbnail 50, a delete 50, against 10,000 a day. Nobody reaches this by hand.
