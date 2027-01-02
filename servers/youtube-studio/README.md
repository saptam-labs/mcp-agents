# YouTube Studio MCP server

**Needs Node 18 or newer and one one-time Google authorisation.** The Google Cloud project described below is needed for this capability only: every other server in this repository needs no account and no setup at all. There is no npm install and no build step, and nothing to configure beyond a token file.

One file, `youtube-mcp.mjs`. Copy it anywhere and run it.

This is the one server here that is better on a laptop than a phone: pushing a 40 MB video from a PC is a different thing from pushing it over a phone's connection.

![A real session with youtube-studio](../../docs/images/youtube-studio-session.png)


## Run it

```sh
npx -y github:saptam-labs/mcp-agents youtube-studio
```

Nothing to clone: that fetches this repository and starts this server. It prints nothing and waits, which is the server listening on stdin; send it one request to see the tools:

```sh
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx -y github:saptam-labs/mcp-agents youtube-studio
```

With the file on your disk, from this folder:

```sh
node youtube-mcp.mjs --client ~/client_secret_xxx.json --token ~/.youtube-studio/token.json
```

Every flag is optional: `--client` is only used the first time, `--token` defaults to `~/.youtube-studio/token.json`, `--video` gives a default file for `upload_video`, and `--state` moves the rest of the state. Environment variables work too: `YOUTUBE_STUDIO_STATE`.

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout.

## Add it to an agent

```json
{
  "mcpServers": {
    "youtube-studio": {
      "command": "node",
      "args": ["/absolute/path/to/youtube-mcp.mjs", "--token", "/home/me/.youtube-studio/token.json"]
    }
  }
}
```

## The one-time Google setup

You need your own OAuth client, because this server acts on your channel and Google requires an application identity for that. It is free, needs no card, and takes about five minutes. Steps 1 to 7 are in Google Cloud, once. Steps 8 to 10 connect the server.

1. Open **console.cloud.google.com**, signed in as the Google account that owns the channel.
2. Top left, the project dropdown, **New project**, name it `youtube-studio`, **Create**, then make sure it is the selected project.
3. Left menu, **APIs and Services**, **Library**. Search **YouTube Data API v3**, open it, **Enable**.
4. Left menu, **APIs and Services**, **OAuth consent screen** (newer consoles call it **Google Auth Platform**). App name `youtube-studio`, your support email and developer contact. Save.
5. On **Audience** or **Test users**: user type **External**, add your own address as a test user, then **Publish app** so the status reads **In production**. Do not skip this: while the app stays in Testing, Google expires the connection every 7 days.
6. On **Data access** (or **Scopes**), add `https://www.googleapis.com/auth/youtube`. That one scope covers upload, edit, delete, thumbnails, channel and playlists.
7. **Credentials**, **Create credentials**, **OAuth client ID**, application type **TVs and Limited Input devices**, name it, **Create**, then download the JSON. Keep that file: it is the `--client` file below.
8. Ask your agent to run `auth_setup`. It reads that JSON and keeps only the client id and secret.
9. Run `auth_begin`. It returns a page and a short code. Open the page on any device, type the code, approve. At the Google warning about an unverified app, **Advanced**, then **Go to youtube-studio (unsafe)**. That is normal for a personal app nobody submitted for verification.
10. Run `auth_check` until it says connected. The refresh token is written to your token file, which is owner-only.

## Try it in a minute

Once the Google setup below is done:

```
Upload ~/Videos/derby-winner.mp4 as a private video called "Last-minute winner vs Mohun Bagan | 90+3",
with a description, tags, and the thumbnail next to it. Then audit the channel and tell me the three
worst things to fix.
```

What comes back, from the run in `docs/transcripts/youtube-studio.txt` and the test suite:

```
upload_video {"path":"~/Videos/derby-winner.mp4","title":"Last-minute winner vs Mohun Bagan | 90+3"}
  -> {"uploaded":true,"video_id":"...","privacy":"private","privacy_verified":true,
      "studio_url":"https://studio.youtube.com/video/.../edit"}

audit_channel {"limit":50}
  -> {"checked":50,"finding_count":...,"findings":[{"video_id":"...","issue":"...","fix":"..."}]}
```

A 40 MB file can outlast one call; it then returns `uploading: true` with a byte count and `upload_continue` finishes the same session.

## The tools

| Tool | What it does |
| --- | --- |
| `auth_setup`, `auth_begin`, `auth_check`, `auth_status`, `auth_forget` | The connection: save the client, get a code, poll it, check it, drop it. |
| `channel_overview` | Subscribers, views, video count, the last uploads with views and likes, and their average. |
| `list_videos` | The channel's own uploads, newest first, filtered by words in the title or description. |
| `get_video` | Everything about one video, with watch and edit links. |
| `upload_video` | Upload a file as a **private** video with title, description, tags, category and thumbnail. Resumes instead of restarting when the file is big. |
| `upload_continue`, `upload_status` | Finish or inspect an upload that outlasted one call. |
| `update_video` | Title, description, tags, category, language. Before and after returned. |
| `set_thumbnail` | Set a custom thumbnail from an image file. |
| `schedule_publish` | Give YouTube a time to publish a private video. Two confirmations, and the reply says what will happen. |
| `delete_video` | Delete one video, with its exact current title as confirmation. |
| `audit_channel` | One issue and one fix per line: titles, descriptions, tags, category, videos too long to be Shorts, thumbnails, channel description, keywords and banner. |

## Safety rules

- **Nothing goes public by accident.** Uploads send `private`, `public` and `unlisted` are refused with a sentence, a smuggled privacy field is refused, and no tool changes a video's privacy. After every upload the video is read back and success is reported only when YouTube says private.
- **An upload that may have landed is never reported as failed.** If the read-back fails, it says the video exists, gives the studio link, and says not to upload it again.
- **Deletion needs the exact current title**, takes one id per call, refuses a list, an array and any bulk flag, and returns and logs the id and title it deleted.
- **Scheduling is the one thing that publishes on its own.** It needs the exact title plus the word `yes-publish-at-this-time`, refuses the past, only works on a private video, and the reply states that YouTube will publish it at that minute.
- Tokens live in the token file, written owner-only, and never in the conversation.

## Quota, in the live numbers

Uploads have their own bucket: 100 a day, 100 a minute. Search has its own 100 a day. Everything else shares 10,000 units a day, where a read is 1, an edit 50, a thumbnail 50 and a delete 50. That is roughly 100 uploads and 200 edits a day before anything runs out, which nobody reaches by hand. The day resets at midnight Pacific, 1:30 PM India time.

## What is tested, and what is not

35 automated checks run the real server as a child process over stdio, with Google's endpoints pointed at a local mock that implements the documented protocol: the device code, the token refresh, a resumable upload answering 308 with a `Range`, videos list, update and delete, the channel, thumbnails and playlist items. Covered: every tool above, the refusals (public, unlisted, a smuggled privacy field, a wrong confirmation title, a bulk delete, a privacy change), a small upload with its privacy read back, a 12 MB upload that resumes through `upload_continue`, the token file being owner-only, the deletion log, the audit's findings, a Google 500 becoming a sentence, and a second run picking the connection up from the token file.

Not tested: a real Google account. That needs his own OAuth client and his own channel, so the first real run is his. The specific unknowns are whether a 40 MB file can be read and pushed within one call on his connection (it resumes if not), and whether Google's consent screen behaves exactly as step 9 describes for an unverified personal app.

## Which clients this was exercised with

- **The official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), over stdio: connect, `tools/list`, and real `tools/call` runs. That is the same client library most desktop and editor clients use.
- **A raw JSON-RPC client** of my own, over stdio, which is how the protocol-level checks below are run.
- **AntiGem**, as a custom stdio MCP server (see `docs/install-antigem.md`).

Not exercised: Claude Desktop, Codex, Cursor and Antigravity on a real machine. They all take the same stdio command, and the handshake, tool list and result shape are verified against the specification and the SDK, but I have not clicked through their install screens. The install guides in `docs/` say so where it matters.
