/** Claude Code host adapter for ssh-remote-core's shared MCP server engine and session runtime. */

import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopPromptsAvailable } from "ssh-remote-core/ssh/binary";
import { parseSshCommand } from "ssh-remote-core/ssh/config";
import type { McpHostAdapter, McpServerControl } from "ssh-remote-core/mcp/server";
import type { McpHostText } from "ssh-remote-core/mcp/text";
import { resolveStateDir, usableDir } from "ssh-remote-core/paths";
import { createSessionRuntime, type GuardConfirmation, type SessionRuntime, type UsedProject } from "ssh-remote-core/session";
import { readHookFile, removeSessionState, writeSessionState } from "./state.ts";
import { usedProjects } from "./transcript.ts";

/** Added to the model's context by the SessionStart hook on every start, resume, clear and compaction. */
export const SESSION_RULE = "ssh-remote plugin: for saved remote SSH projects use its tools (mcp__plugin_ssh-remote_ssh__*). If they are missing or keep failing, tell the user (in the terminal app, /mcp reconnects them); do not work around them with ssh or scp in Bash.";

export const CLAUDE_HOST_TEXT: McpHostText = {
  hostName: "Claude Code",
  builtInToolsIntro: "Claude Code's built-in tools act only on this machine",
  memoryEditTools: "Claude Code's Read/Edit tools",
  editToolReference: "the local Edit tool",
  instructionFilesLabel: "AGENTS.md, CLAUDE.md, and GEMINI.md",
};

export function claudeGuardCancelMessage(project: string, guard: string, tool: string): string {
  const what = tool === "bash" ? "command" : tool;
  return `The approval dialog for this ${what} on ${project} (guard: ${guard}) was cancelled or could not be shown, so it did not run. Hosts that embed Claude Code (for example Paseo) and headless claude -p cancel these dialogs automatically. Do not retry; tell the user it needs approval in an interactive Claude Code session, or a relaxed guard (ssh-remote edit ${project} guard=).`;
}

// Verified: Claude Code spawns stdio servers directly. CLAUDE_PID is deliberately not read: it can be inherited from an outer session.
const resolveClaudePid = (): number => process.ppid;

const resolveCliBundlePath = (): string => {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(basename(here) === "dist" ? here : join(here, "..", "dist"), "cli.mjs");
};

let transcriptCache: { path: string; size: number; mtimeMs: number; used: Map<string, UsedProject> } | undefined;

export function clearTranscriptCache(): void {
  transcriptCache = undefined;
}

function discoverFromTranscript(
  claudePid: number,
  name: string,
  savedSshCommandOf: (projectName: string) => string | undefined,
): UsedProject | undefined {
  try {
    const path = readHookFile(claudePid)?.transcriptPath;
    if (!path) return undefined;
    const { size, mtimeMs } = statSync(path);
    if (!transcriptCache || transcriptCache.path !== path || transcriptCache.size !== size || transcriptCache.mtimeMs !== mtimeMs) {
      transcriptCache = { path, size, mtimeMs, used: usedProjects(readFileSync(path, "utf8"), savedSshCommandOf) };
    }
    return transcriptCache.used.get(name);
  } catch {
    return undefined;
  }
}

function persistClaudeSession(claudePid: number, stateDir: string, session: SessionRuntime): void {
  try {
    const saved = session.catalog().projects;
    writeSessionState({
      version: 1,
      claudePid,
      serverPid: process.pid,
      sessionId: process.env.CLAUDE_CODE_SESSION_ID || null,
      stateDir,
      updatedAt: Date.now(),
      projects: session.projects.map(({ name, cwd, connected }) => ({
        name,
        cwd,
        connected,
        ...(saved[name]?.guard ? { guard: saved[name]!.guard } : {}),
      })),
    });
  } catch { /* the state file is informational; never fail the operation that changed state */ }
}

const ALWAYS_LOAD_TOOLS = new Set(["remote", "bash", "read", "edit"]);

export function createClaudeAdapter(version: string, onReady?: (control: McpServerControl) => void): McpHostAdapter {
  const claudePid = resolveClaudePid();
  const stateDir = resolveStateDir();
  return {
    version,
    stateDir,
    pluginDataDir: usableDir(process.env.SSH_REMOTE_PLUGIN_DATA),
    cliBundlePath: resolveCliBundlePath(),
    sessionId: process.env.CLAUDE_CODE_SESSION_ID || null,
    hostText: CLAUDE_HOST_TEXT,
    localToolHint: "Claude Code's own tools",
    memoryEditHint: "the local Edit tool",
    guardCancelMessage: claudeGuardCancelMessage,
    toolMeta: (name) => ALWAYS_LOAD_TOOLS.has(name) ? { "anthropic/alwaysLoad": true } : undefined,
    fallbackLocalCwd: () => process.env.CLAUDE_PROJECT_DIR || process.cwd(),
    useMcpRoots: false,
    eagerDefaultSession: true,
    discoverUsed: (_conversationKey, _extra, name, savedSshCommandOf) => discoverFromTranscript(claudePid, name, savedSshCommandOf),
    onPersistSession: (_conversationKey, session) => persistClaudeSession(claudePid, stateDir, session),
    onShutdownSession: () => removeSessionState(claudePid),
    onServerReady: (control) => {
      onReady?.(control);
    },
  };
}

export interface ClaudeSessionDeps {
  elicit(message: string, signal?: AbortSignal): Promise<GuardConfirmation>;
  elicitationSeconds?: number;
}

/** Direct Claude Code session runtime factory (used by session unit tests). */
export function createClaudeSession(deps: ClaudeSessionDeps): SessionRuntime {
  const claudePid = resolveClaudePid();
  const stateDir = resolveStateDir();
  let runtime!: SessionRuntime;
  runtime = createSessionRuntime({
    stateDir,
    route: { kind: desktopPromptsAvailable() ? "desktop" : "none" },
    localCwd: () => process.env.CLAUDE_PROJECT_DIR || process.cwd(),
    localToolHint: "Claude Code's own tools",
    memoryEditHint: "the local Edit tool",
    guardCancelMessage: claudeGuardCancelMessage,
    confirm: deps.elicit,
    confirmationTimeoutSeconds: deps.elicitationSeconds,
    loginCommand: (name) => `ssh-remote login ${name}`,
    discoverUsed: (name) => discoverFromTranscript(claudePid, name, (n) => {
      try { const saved = runtime.catalog().projects[n]; return saved ? parseSshCommand(saved.ssh).command : undefined; }
      catch { return undefined; }
    }),
    onStateChange: () => persistClaudeSession(claudePid, stateDir, runtime),
  });
  return runtime;
}
