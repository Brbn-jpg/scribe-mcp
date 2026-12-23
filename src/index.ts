#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_BASE_URL } from "./link.ts";
import { createScribeServer } from "./server.ts";

/** TODRAWN_SCRIBE_URL points links at another deployment, e.g. http://localhost:3000. */
function baseUrlFromEnv(): string {
  const raw = process.env.TODRAWN_SCRIBE_URL?.trim();
  if (!raw) return DEFAULT_BASE_URL;
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`TODRAWN_SCRIBE_URL must be an http(s) URL, got ${raw}`);
  }
  return url.origin;
}

const [command] = process.argv.slice(2);
if (command === "install-browser") {
  // the explicit first-run step for a machine without Chrome, Edge or Chromium
  const { installBrowser } = await import("./browser.ts");
  try {
    const browser = await installBrowser((chunk) => process.stderr.write(chunk));
    console.log(`${browser.name} is installed: ${browser.path}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
} else if (command !== undefined) {
  console.error(`Unknown command "${command}". Run without one to start the MCP server, or with install-browser to download a browser for exports.`);
  process.exitCode = 1;
} else {
  const server = createScribeServer({ baseUrl: baseUrlFromEnv() });
  await server.connect(new StdioServerTransport());
  // the client is gone when stdin ends: stop a render instead of leaving a browser behind
  process.stdin.on("close", () => void server.close());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit());
}
