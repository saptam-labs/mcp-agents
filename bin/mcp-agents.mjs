#!/usr/bin/env node
// One entry point for every server in this repository.
// Usage: npx -y github:saptam-labs/mcp-agents <server-name> [--state DIR ...]
// Everything that is not this launcher's own flag is passed straight to the server.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const SERVERS = {
  "news-studio": "servers/news-studio/news-mcp.mjs",
  "youtube-studio": "servers/youtube-studio/youtube-mcp.mjs",
  "json-tools": "servers/json-tools/json-mcp.mjs",
  "feed-reader": "servers/feed-reader/feed-mcp.mjs",
  "wp-drafts": "servers/wp-drafts/wp-mcp.mjs",
  "mcp-bootaudit": "servers/mcp-bootaudit/mcp-bootaudit.mjs",
};

const argv = process.argv.slice(2);
const first = argv[0];

function usage(stream, code) {
  const names = Object.keys(SERVERS).join(" ");
  stream.write(
    "Usage: npx -y github:saptam-labs/mcp-agents <server> [args...]\n\n" +
      "Servers:\n" +
      Object.entries(SERVERS)
        .map(([name, file]) => `  ${name.padEnd(15)} ${file}`)
        .join("\n") +
      "\n\nExample:\n  npx -y github:saptam-labs/mcp-agents news-studio --state ~/.news-studio\n\n" +
      `Servers available: ${names}\n`
  );
  process.exit(code);
}

if (!first || first === "-h" || first === "--help" || first === "help") usage(process.stderr, first ? 0 : 1);
if (first === "--version" || first === "-v") {
  process.stderr.write("mcp-agents\n");
  process.exit(0);
}

const rel = SERVERS[first];
if (!rel) {
  process.stderr.write(`Unknown server: ${first}\n\n`);
  usage(process.stderr, 1);
}

const child = spawn(process.execPath, [path.join(ROOT, rel), ...argv.slice(1)], { stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    try { child.kill(signal); } catch {}
  });
}
child.on("error", (err) => {
  process.stderr.write(`Could not start the server: ${err.message}\n`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code === null ? 1 : code);
});
