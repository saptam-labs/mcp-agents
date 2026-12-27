---
name: Phone files
description: Read, write and list files on the phone with the Phone Files tools, so work survives the chat.
---

# Working with files on the phone

Four tools: `list_files`, `read_file`, `write_file`, `file_info`. They reach the terminal home, `~/` and `/sdcard`, and nowhere else.

## When to use them

- Keeping a note or a plan that has to survive a restart: write it to `~/agent/<name>.md`.
- Reading a log or a config the app or a build produced.
- Saving generated output for the user to open later.

## Habits that avoid trouble

1. `file_info` or `list_files` before `read_file` if you are unsure of the size: `read_file` refuses anything over 512 KB, or 128 KB as base64.
2. `write_file` will **not** replace an existing file. If it says a file is already there, pass `overwrite: true` to replace it or `append: true` to add to it. That is deliberate: an accidental overwrite is the one mistake this plugin cannot undo.
3. Every `read_file` returns an `integrity` field. `ok` means the file matches the last write this plugin made. `incomplete` means a write did not finish, so treat the content as possibly truncated. `mismatch` means it changed since that write. `unrecorded` means this plugin never wrote it, which is normal for the user's own files.
3. Keep your own files under one folder (`~/agent/`) so the user can find and delete them in one place.
4. Paths are absolute or start with `~`. Do not assume a working directory.
