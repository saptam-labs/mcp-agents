# JSON Tools MCP server

**Needs nothing but Node 18 or newer. No npm install, no build step, no configuration at all:** no files, no network, no storage, nothing to set up.

One file, `json-mcp.mjs`. Copy it anywhere and run it.

## Run it

```sh
node json-mcp.mjs
```

It speaks MCP over stdio: JSON-RPC, one message per line, on stdin and stdout.

## Add it to an agent

```json
{
  "mcpServers": {
    "json-tools": {
      "command": "node",
      "args": ["/absolute/path/to/json-mcp.mjs"]
    }
  }
}
```

Anything that can start a stdio MCP server can run this. There is nothing else to do: it needs no state directory, because it keeps nothing.

## The tools

| Tool | What it does |
| --- | --- |
| `json_query` | One value out of a document by path: `items[0].name`, `config.retries`, `user["weird.key"]`. Dot and bracket paths, quoted keys allowed. The result is capped at 20000 characters with a `truncated` flag. |
| `json_shape` | The structure instead of the content: keys and their types, array lengths, one sample element per array. Use it to understand a large payload cheaply. |
| `json_validate` | Whether a string is valid JSON, and when it is not, the error and the offset where it breaks. |

## What it gets right

- `__proto__` and `constructor` cannot be used to reach the prototype, while a real `__proto__` key in the data is still readable.
- A document over 5,000,000 characters is refused with a sentence instead of freezing.
- An invalid document reports a position even when the engine's own message does not, so an agent can look at the right place.
- Every error is a sentence a person can act on: no stack traces, no bare `undefined`.
- It is the cheapest server here to run anywhere, because it does nothing but arithmetic on a string.

## Safety rules

- No files, no network, no storage: it only ever sees the string you pass it.
- `__proto__` and `constructor` cannot be used to reach the prototype of anything.
- A document over 5,000,000 characters is refused rather than allowed to hang the process.

## What is tested, and what is not

Part of the same 27-check run: nested and quoted paths, a missing key, an out-of-range index, `__proto__` being refused, shape at a depth, valid and invalid documents with a position, an oversized document, and an unknown tool. Every error message is checked for being a sentence.

Not tested: nothing here talks to a network or a disk, so what is left is Node's own JSON parser. If the engine changes its wording, the message changes; the position is computed by this server when the engine does not give one.
