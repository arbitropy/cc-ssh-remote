/**
 * `ssh-remote`: manage the saved remote projects from a shell (Claude Code's `!ssh-remote ...`) and feed the status line.
 * Thin Claude Code wrapper over ssh-remote-core/cli-core; plain text out, exit 0 / 1 (error) / 2 (usage).
 */

import { drainStdin, readStdin, runCli, type CliSessionState } from "ssh-remote-core/cli-core";
import { formatStatusline } from "ssh-remote-core/format";
import { resolveStateDir, usableDir } from "ssh-remote-core/paths";
import { SESSION_RULE } from "./adapter.ts";
import { pruneHookFiles, readSessionState, writeHookFile, type SessionStateFile } from "./state.ts";

const USAGE = `Usage: ssh-remote [list]
       ssh-remote add NAME SSH CWD [NOTE...]
       ssh-remote edit NAME key=value...    (keys: ssh, cwd, note, guard, local, forwards; "key=" clears it)
       ssh-remote remove NAME
       ssh-remote memory NAME
       ssh-remote login NAME                (log in to the project's host in this terminal; every session then shares the login)
       ssh-remote logout [NAME]             (end the shared login of one project's host, or all shared logins)
       ssh-remote status                    (this Claude Code session's projects)
       ssh-remote statusline                (one line for Claude Code's statusLine command)
       ssh-remote session-start             (used by the plugin's SessionStart hook)
       ssh-remote help`;

const claudePid = (): number | undefined => {
  const pid = Number(process.env.CLAUDE_PID);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
};

/** The live session of the Claude Code process this command runs under, if its MCP server is up. */
const currentSession = (pid = claudePid()): SessionStateFile | undefined => (pid ? readSessionState(pid) : undefined);

/** A state directory set on purpose (SSH_REMOTE_STATE_DIR) wins; else the one the plugin's server of this session uses, else the default the server would resolve. */
const resolveCliStateDir = (session: CliSessionState | undefined): string =>
  usableDir(process.env.SSH_REMOTE_STATE_DIR) ?? (session?.stateDir || resolveStateDir());

async function statusline(): Promise<void> {
  try {
    await drainStdin(50);
    const session = currentSession(claudePid() ?? process.ppid);
    const line = session ? formatStatusline(session.projects) : "";
    if (line) process.stdout.write(`${line}\n`);
  } catch { /* a status line never fails loudly */ }
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/**
 * The plugin's SessionStart hook (every source). Records where this Claude Code process's transcript is (the server reads it when a
 * restarted server must find out which projects the conversation used), then tells the session's server what happened: SIGUSR1 on
 * /clear and /resume (reset), SIGUSR2 on compaction (send the context again). Prints the rule the model gets as context.
 * Never fails: exit 0 whatever happens.
 */
async function sessionStart(): Promise<number> {
  try {
    let input: Record<string, unknown> = {};
    try { input = JSON.parse(await readStdin(1000)) ?? {}; } catch { /* missing or invalid input: nothing to record */ }
    const pid = claudePid();
    const source = text(input.source);
    const transcriptPath = text(input.transcript_path);
    if (pid) {
      if (transcriptPath) writeHookFile({ version: 1, claudePid: pid, sessionId: text(input.session_id) ?? null, transcriptPath, source: source ?? null, at: Date.now() });
      pruneHookFiles(pid);
      // After the file: a reset must find the new transcript there.
      const session = source === "clear" || source === "resume" || source === "compact" ? currentSession(pid) : undefined;
      if (session) process.kill(session.serverPid, source === "compact" ? "SIGUSR2" : "SIGUSR1");
    }
  } catch { /* the hook never blocks the session */ }
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: SESSION_RULE } })}\n`);
  return 0;
}

process.exitCode = await runCli(process.argv.slice(2), {
  usage: USAGE,
  hostName: "Claude Code",
  connectHint: (name) => `ask Claude to connect it (remote connect ${name})`,
  currentSession,
  resolveStateDir: resolveCliStateDir,
  statusline,
  extraCommands: { "session-start": sessionStart },
});
