---
name: Connecting YouTube
description: The one-time Google setup that connects this plugin to a YouTube channel, the exact click order, and what each connection error means.
---

# Connecting the channel, once

The connection is a Google OAuth client that the person creates in their own Google Cloud project. It is free, needs no card, and takes about five minutes. Read the steps out one at a time, in this order, and wait for them to say each one is done.

## What they do

1. On any device, open **console.cloud.google.com**, signed in as the Google account that owns the channel.
2. Top left, the project dropdown, **New project**, name it `antigem-youtube`, **Create**. Wait for it to appear, then make sure that project is the selected one.
3. Left menu, **APIs and Services**, **Library**. Search **YouTube Data API v3**, open it, **Enable**.
4. Left menu, **APIs and Services**, **OAuth consent screen** (newer consoles call it **Google Auth Platform**). App name `Antigem YouTube`. Support email and developer contact: their own address. Save.
5. On **Audience** or **Test users**: user type **External**, add their own Gmail as a test user, then click **Publish app** so the status reads **In production**. This step is not optional: while the app stays in Testing, Google expires the connection every 7 days and they would have to authorise again.
6. On **Data access** (or **Scopes**), add `https://www.googleapis.com/auth/youtube`. That one scope covers upload, edit, delete, thumbnails, channel and playlists.
7. Left menu, **Credentials**, **Create credentials**, **OAuth client ID**. Application type **TVs and Limited Input devices**. Name `antigem-youtube`. **Create**. Then use the download button on that client and keep the JSON file; it usually lands in Downloads.
8. Back here: `auth_setup`. It finds the downloaded file and reads the client id and secret itself. The secret never goes through chat, so never ask them to paste it.
9. `auth_begin`. It returns a page and a short code. They open the page on any device, type the code, and approve. At the Google warning about an unverified app they tap **Advanced**, then **Go to Antigem YouTube (unsafe)**. That is expected for a personal app nobody has submitted for verification.
10. `auth_check` until it says connected. It may say `pending` for a minute or two; that just means they have not finished approving. If it says to wait, wait the number of seconds it gives.

## When it goes wrong

- **"No client_secret JSON file was found in Downloads."** They may have kept the id and secret on screen instead of downloading. Ask them to download the JSON from the Credentials page, or pass its full path to `auth_setup`.
- **"That JSON has no client_id and client_secret."** Wrong file. It should be named `client_secret_....json` and contain a block with `client_id` and `client_secret`.
- **"This Google account has no YouTube channel."** They signed in with a different account from the one that owns the channel. `auth_forget`, then `auth_begin` again and pick the right account on the Google screen.
- **Connection dies after about a week.** The OAuth app is still in Testing. Go back to step 5 and publish it.
- **"Google no longer accepts the saved YouTube connection."** The grant was revoked or expired. `auth_begin` and approve again; nothing else is needed.
- **HTTP 403 with a quota message.** The daily quota is used up. It resets at midnight Pacific, which is 1:30 PM India time.

## What this connection can and cannot do

It acts as the channel owner for the scopes granted. That includes deleting videos, which is why `delete_video` insists on the exact title. `auth_forget` removes the tokens from the phone; the grant can also be revoked from the Google Account's third-party access page.
