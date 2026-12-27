---
name: WordPress Drafts
description: Turn a News Studio .txt draft into a WordPress draft. Drafts only, never publishing.
---

# Drafts into WordPress

## The one rule

This plugin creates **drafts**. It has no publish path, and you must not look for one: if the user asks you to publish, say that the plugin cannot and that they publish from WordPress themselves. That is deliberate.

## Setup, once

1. In WordPress: **Users → Profile → Application Passwords**, create one named after the phone. Copy the password it shows (it has spaces).
2. Save it to a file on the phone, for example `~/wp-app-password.txt`, so it does not pass through the chat.
3. `wp_setup {site_url:"https://example.com", username:"…", app_password_file:"~/wp-app-password.txt"}`.
4. `wp_status` should answer `reachable: true` with the right display name.

If `wp_status` says 401, the username or application password is wrong, or the host has disabled application passwords. If it says 404, the site URL is wrong or the REST API is blocked.

## The loop

1. News Studio writes `~/news-drafts/<date>-<slug>.txt`.
2. `wp_create_draft {draft_path:"~/news-drafts/…txt"}`. Headline becomes the title, `##` sections become `h2`, `- ` lines become a list, tags are matched or created.
3. Report the `edit_link` to the user. They open it, check the image and the category, and press publish.
4. `wp_list_drafts` shows what is already waiting on the site.

## When a create is not clean

- `created: true, verified: true`: the post is a draft and was read back as one. Report the edit link.
- `created: true, verified: false`: the post exists but the site did not answer the read-back. Tell the user it was created and that they should open the edit link to confirm. **Do not create it again.**
- `created: "unknown"`: the create request never came back, so nobody knows. Run `wp_list_drafts` and look for that slug before anything else. If it is there, it exists; if it is not, the create did not land and it is safe to run again. Never say "it failed, try again" in this case.

## What it will not do, and why it matters

- It never sends any status except `draft`, and it reads every created post back to confirm the status is still `draft`. If the site reports anything else, it stops and says so loudly.
- It refuses to create a second post with the same slug. If it says a post already exists, open that one rather than working around it.
- It does not upload images. The image caption stays in the draft header for the user to place in the editor.
- `Notes:` in the header is for the user and is never sent to the site.
