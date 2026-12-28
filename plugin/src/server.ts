/** Claude Code MCP server for cc-ssh-remote: one process per Claude Code session, speaking MCP over stdio. */

import { startMcpServer, type McpServerControl } from "ssh-remote-core/mcp/server";
import pkg from "../../package.json" with { type: "json" };
import { clearTranscriptCache, createClaudeAdapter } from "./adapter.ts";

let control: McpServerControl | undefined;
// SIGUSR1 = reset (sent by `ssh-remote session-start` from Claude Code's SessionStart hook on /clear and /resume).
// SIGUSR2 = compaction (connections stay, context is sent again).
// Install before startMcpServer writes the first session state file: the default action of these signals kills the process.
process.on("SIGUSR1", () => { clearTranscriptCache(); void control?.resetSession().catch(() => {}); });
process.on("SIGUSR2", () => { control?.compactSession(); });

await startMcpServer(createClaudeAdapter(pkg.version, (c) => { control = c; }));
