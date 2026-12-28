# cc-ssh-remote

[中文文档](README.zh-CN.md)

A Claude Code plugin that lets Claude work on **saved remote SSH projects**. Claude Code's own `Read`, `Edit`, `Bash` and the rest keep acting on the local machine; this plugin adds an MCP server (`ssh`) with remote `read`, `write`, `edit`, `bash`, `grep` and `glob` tools, per-project instructions and memory, `readonly`/`confirm` guards, and an `ssh-remote` command line tool. Connections use your own OpenSSH, so your `~/.ssh/config`, keys, agent and jump hosts work as they do in a terminal.

The project list (`ssh-remote-config.json`) and the project memory are shared with the pi extension [pi-ssh-remote](https://github.com/arbitropy/pi-ssh-remote): a project saved in one is available in the other. Both are built on [ssh-remote-core](https://github.com/arbitropy/ssh-remote-core).

## Install

```sh
claude plugin marketplace add arbitropy/cc-ssh-remote
claude plugin install ssh-remote@cc-ssh-remote
```

Requires Node.js 20+ and OpenSSH 8.4+. The remote server must provide Bash, SFTP and GNU `timeout`. For a local checkout use `claude plugin marketplace add /path/to/cc-ssh-remote`.

A session starts with nothing connected. Add a project once (ask Claude, or type `!ssh-remote add NAME SSH CWD [NOTE...]`), then Claude connects it with `remote(action="connect", name=...)`:

```text
You:    Add a remote project gpu-box: ssh -p 2202 root@gpu-box.example.com, directory /srv/project.
Claude: remote add → Saved and connected gpu-box (instructions and memory follow)
```

## How connecting works

`ssh-remote` uses your OpenSSH: a project connects whenever `ssh <its destination>` connects from your terminal (same `~/.ssh/config`, `known_hosts`, keys, agent and jump hosts). When ssh needs to ask you something (trust a new host, a password, a key passphrase), a desktop dialog asks; with no desktop it stops and tells you to run `ssh-remote login <project>` once in a terminal. One login is shared by every session (Claude Code terminal app, Paseo, headless runs, pi) until it has been idle for 4 hours (setting `login_idle` / `SSH_REMOTE_LOGIN_IDLE`).

- **Requirements:** OpenSSH 8.4 or newer (`ssh` on `PATH`); Linux or macOS (Windows through WSL). On Linux desktops a dialog program for the prompts: `kdialog`, `zenity` or an `ssh-askpass` (your own `SSH_ASKPASS` is used first); macOS uses `osascript`.
- **Settings:** `login_idle` (plugin option or `SSH_REMOTE_LOGIN_IDLE`, for example `30m`; default `4h`), `desktop_prompts` (plugin option, or `SSH_REMOTE_DESKTOP_PROMPTS=false`: never open a dialog), `state_dir` (see below) and `SSH_REMOTE_SSH_CONFIG` (an ssh config file passed with `-F` instead of `~/.ssh/config`; OpenSSH ignores `$HOME` for its config).
- **Logins:** `ssh-remote login NAME` logs in from a terminal and shares the login; `ssh-remote logout [NAME]` ends one project's login or all of them. The `forget` action also ends the login of a project's host.
- **The project's ssh field** takes only `-p`, `-l`, `-i`, `-J` (and `-o ProxyJump=...`); anything else belongs in `~/.ssh/config`. Identity paths are absolute or start with `~/`.
- **Adding checks the login and the directory:** `add` (the tool action and `ssh-remote add`) logs in like a connect and looks for the directory. A missing directory on a reachable host is not saved and the host's home and a likely alternative are named; an unreachable host, or a login that needs you, keeps the project saved and says what is needed. `edit` of the ssh command or directory is checked the same way.
- A changed host key is always refused, and nothing is sent to it.
- Hosts trusted in the old `ssh-remote-known-hosts.json` are accepted automatically once (OpenSSH then records them in `known_hosts`).

## The shared project list

The plugin reads and writes the same catalog and project memory as pi-ssh-remote. The state directory is the first set of the plugin option `state_dir`, `SSH_REMOTE_STATE_DIR` and `PI_CODING_AGENT_DIR`, else `~/.pi/agent`. If pi runs with a non-default `PI_CODING_AGENT_DIR`, set `state_dir` to that directory. Each project's memory is `ssh-remote-memories/projects/NAME.json` in it.

## Tools

All remote tools except `remote` take a required `project`, which must be connected in this session or be one that reconnects by itself (see below). There is no focus, so every call names its project; Claude Code's own `Read`/`Bash`/... keep acting on the local machine.

- `remote`: list, connect, disconnect, status, chdir, memory, copy, forward/unforward, forget, add (saves and connects), edit, remove. `status` shows a git block for each connected project and `copy` moves one file (up to 50 MB) between the local machine and projects.
- `read`, `write`, `edit`: files on the remote (numbered lines with `offset`/`limit`; atomic writes; exact string replacement).
- `bash`: a command in the project directory; long output is cut to the tail and saved to a local file (use `read` for file contents: it keeps the beginning and pages with `offset`). `timeout` is in milliseconds (default 120000, at most 3600000, which is one hour; larger values are clamped). The optional `stdin_file` streams a local file (up to 50 MB) into the command's stdin, for example SQL for `psql -f -`, so it need not be inlined into the command; without it stdin is at EOF, so a command that reads it does not hang.
- `grep`, `glob`: content search with ripgrep (which honours `.gitignore`; the `grep -r` fallback skips `.git` and `node_modules`) and glob search with fd or find (skipping `.git` and `node_modules`).

Connecting returns the project's instructions (for every directory from the project directory up to `/`, the first `AGENTS.override.md`/`AGENTS.md`/`AGENTS.MD`, the first `CLAUDE.md`/`CLAUDE.MD`, and the first `GEMINI.md`/`GEMINI.MD` when present, outermost directory first) and its memory. Claude should stay connected for the whole session (connections are pooled): reconnecting a project whose instructions and memory have not changed returns one `unchanged since HH:MM UTC` line instead of resending them.

### Reconnecting after a restart

Hosts such as Paseo, `claude --resume` and `/mcp` restart the MCP server in the middle of a conversation, and a new server has nothing connected. A call that names a saved project which is not connected connects it by itself when the project was used earlier in this conversation (and not disconnected since); any other project still needs `connect`. The call's result then starts with `[remote] Reconnected NAME (...) (used earlier in this conversation).` followed by the same text a connect returns; concurrent calls connect once. A project whose connection was lost and could not be re-established reconnects the same way, unless you or Claude disconnected it. A restarted server finds out what the conversation used by reading its transcript (its path comes from the `SessionStart` hook), following the active branch only, so abandoned branches after a rewind or fork are not counted, and it reconnects at the working directory of the last `connect`/`chdir`/reconnect result. Failed calls and projects that were disconnected, forgotten or removed later do not count.

The plugin's single `SessionStart` hook (`ssh-remote session-start`, every source) records the transcript path, resets the plugin when the session is cleared or resumed (`/clear`, and `/resume` inside a running session: everything is disconnected, then used projects reconnect from the resumed conversation), tells the server to send each connected project's instructions and memory again with its next result after Claude Code compacts the conversation (connections are not touched), and gives Claude one rule as context: use the plugin's tools for saved remote projects, tell the user when they are missing or keep failing (in the terminal app `/mcp` reconnects them), and do not work around them with `ssh` or `scp` in Bash.

## Guards

Guards are enforced by the server and ask through Claude Code's approval dialog: `readonly` blocks `write`/`edit` and asks before any `bash` command that is not provably read-only, `confirm` asks before every `write`, `edit` and `bash`. A declined or unanswerable dialog is a denial, so headless `-p` runs deny guarded calls. Hosts that embed Claude Code (for example Paseo) cancel these dialogs automatically, so guarded calls are refused there; the error says that the dialog was cancelled, not that the user declined. Use a relaxed guard (`ssh-remote edit NAME guard=`) for such hosts. `SSH_REMOTE_ELICITATION_TIMEOUT_MS` changes the 120 s limit for an unanswered dialog.

## CLI

The plugin's `bin/` is on the PATH of Claude Code's Bash tool, so type `!ssh-remote list|add|edit|remove|memory|login|logout|status` in a session (`ssh-remote help` for the forms). Inside a session the CLI uses the same state directory as that session's server. Guard changes made with `edit` apply to the running session at once.

## Status line

Optional: the server writes a stable launcher into its plugin data directory, so a user setting can point at it (`ssh: prod● staging○`, `(ro)`/`(confirm)` for guards):

```json
"statusLine": {"type": "command", "command": "~/.claude/plugins/data/ssh-remote-cc-ssh-remote/statusline.sh"}
```

## Startup diagnostics

When the plugin data directory is available the server appends `start`, `listen`, `ready` and `deferred` lines to `startup.log` there (`~/.claude/plugins/data/ssh-remote-cc-ssh-remote/startup.log`; time, pid, parent pid, Claude Code session id, version, `uptime_ms` since the process started, and the milliseconds of each step). A server that starts slowly shows as a large `uptime_ms` on `start`; one that never finishes the handshake has no `ready` line. The file keeps the last 200 lines once it passes 400.

## Development

    npm install               # ssh-remote-core comes from ../ssh-remote-core (file:) until it is pinned to a git tag
    npm run build             # bundles plugin/src into plugin/dist/{server,cli,askpass-helper}.mjs; commit the result
    node_modules/ssh-remote-core/harness/mock-env.sh up
    env -u CLAUDE_PID npm test
    node_modules/ssh-remote-core/harness/mock-env.sh down

`plugin/dist/` is committed (the plugin installs without a build step) and a test checks it is up to date. `test/MANUAL-TESTS.md` is the checklist for what the mocks cannot cover. `test/harness/claude.sh` runs the real `claude` against the mock hosts with a scripted fake model; see `test/harness/README.md`.

MIT licensed.
