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

1. `file_info` or `list_files` before `read_file` if you are unsure of the size: `read_file` refuses anything over 512 KB.
2. `write_file` overwrites by default. Use `append: true` for logs, and a dated name for anything you might want to keep twice.
3. Keep your own files under one folder (`~/agent/`) so the user can find and delete them in one place.
4. Paths are absolute or start with `~`. Do not assume a working directory.
