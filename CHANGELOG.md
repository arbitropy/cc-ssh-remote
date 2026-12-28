# Changelog

All notable user-visible changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow the policy documented in `AGENTS.md`.

## [Unreleased]

## [0.2.2] - 2026-12-28

### Added

- Support for host-agnostic `~/.config/ssh-remote/settings.json` (`{ "stateDir": "..." }`) via `ssh-remote-core` `v0.2.1`.

### Changed

- Updated `ssh-remote-core` to `v0.2.1`.

### Fixed

- None.

## [0.2.1] - 2026-12-28

### Added

- None.

### Changed

- Migrated the plugin to a thin Claude Code adapter over `ssh-remote-core` `v0.2.0`'s shared session runtime, MCP server engine, and CLI core.
- Remote instruction discovery now uses the shared rule loading `AGENTS.override.md`/`AGENTS.md`/`AGENTS.MD`, `CLAUDE.md`/`CLAUDE.MD`, and `GEMINI.md`/`GEMINI.MD` per directory.

### Fixed

- None.

## [0.2.0] - Unreleased

### Added

- Moved from pi-ssh-remote into its own repository, `cc-ssh-remote`. The plugin is now the `plugin/` folder and the marketplace is named `cc-ssh-remote`, so installing is `claude plugin marketplace add arbitropy/cc-ssh-remote` and `claude plugin install ssh-remote@cc-ssh-remote`; the plugin name `ssh-remote` and the tool names are unchanged. The plugin data directory is now `~/.claude/plugins/data/ssh-remote-cc-ssh-remote/` (it was `ssh-remote-pi-ssh-remote`), so a `statusLine` setting that points at `statusline.sh` there needs the new path. The shared code comes from the `ssh-remote-core` package and is bundled into `plugin/dist/`.
- Added a Claude Code plugin (`plugin/`, installable with `claude plugin marketplace add arbitropy/cc-ssh-remote` and `claude plugin install ssh-remote@cc-ssh-remote`; the root `.claude-plugin/marketplace.json` is the marketplace manifest). Its MCP server exposes `remote` (list, connect, disconnect, status, chdir, memory, copy, forward, unforward, forget, add, edit, remove), `read`, `edit`, `write`, `bash`, `grep`, and `glob` on saved remote projects, each call naming its connected `project` instead of using a focus, and shares the catalog, project memory, and known hosts with the pi extension pi-ssh-remote (the plugin option `state_dir` points at a non-default `PI_CODING_AGENT_DIR`). Connecting returns the project's instructions and memory in the tool result; unlike pi, which takes one file per directory, the plugin loads both the first `AGENTS.override.md`/`AGENTS.md`/`AGENTS.MD` and the first `CLAUDE.md`/`CLAUDE.MD` of every directory. A tool call that names a saved project which is not connected connects it automatically when the project was used earlier in the conversation and not disconnected since, so hosts that restart the MCP server mid-conversation (Paseo, `claude --resume`, `/mcp` reconnect) and connections that were lost keep working; the result starts with `[remote] Reconnected NAME (...) (used earlier in this conversation).` and the same text a connect returns, concurrent calls connect once, and projects that were not used (or were disconnected, forgotten, removed, or only used on an abandoned branch after a rewind or fork) still need `connect`. A restarted server reads the conversation transcript (path recorded by the plugin's `SessionStart` hook; the active branch only) to find the used projects and their last working directory. One `SessionStart` hook for every source (`ssh-remote session-start`) records the transcript path, resets the plugin on `/clear` and `/resume` inside a running session (`SIGUSR1`), re-sends the instructions and memory of each connected project with its next result after compaction (`SIGUSR2`), and adds a rule to the model's context: use the plugin's tools for saved remote projects, tell the user when they are missing or keep failing, and do not work around them with `ssh` or `scp` in Bash. Reconnecting a project whose instructions and memory are unchanged returns one `unchanged since HH:MM UTC` line instead of resending them (the server instructions tell the model to stay connected). The server answers the MCP handshake before the memory import and the status line launcher run, and appends `start`/`listen`/`ready`/`deferred` lines with timings to `startup.log` in the plugin data directory (the last 200 lines are kept once it passes 400). `bash` takes a `timeout` of up to 3,600,000 ms (larger values are clamped, and the result says so), an optional `stdin_file` (a local file of up to 50 MB streamed to the command's stdin; guard dialogs show it) and gives the command EOF on stdin otherwise, and its description steers file reads to `read` (a cut result ends with a hint). `readonly` and `confirm` guards are enforced by the server through MCP elicitation (Claude Code's approval dialog; a declined, unanswerable, or headless `-p` call is denied, and the error says whether the user declined, the dialog was cancelled or could not be shown (as in hosts that embed Claude Code, such as Paseo), or nobody answered in time; `SSH_REMOTE_ELICITATION_TIMEOUT_MS` overrides the 120 s limit), and a new or changed host key is confirmed in a dialog instead of a terminal prompt. The plugin also ships an `ssh-remote` CLI (`list`, `add`, `edit`, `remove`, `memory`, `status`, run as `!ssh-remote ...` inside Claude Code, using the same state directory as the session's server) and an `ssh-remote statusline` command for Claude Code's `statusLine` setting (`ssh: prod● staging○`, with `(ro)`/`(confirm)` guard marks; the server writes a stable launcher to `~/.claude/plugins/data/ssh-remote-cc-ssh-remote/statusline.sh`).
- Added the `ssh-remote login NAME` and `ssh-remote logout [NAME]` CLI commands: `login` logs in from a terminal, answering ssh's own prompts, and shares the login with every session; `logout` ends one project's shared login or all of them. The plugin's `forget` action ends the project's shared login too.

### Changed

- Connecting now uses your OpenSSH instead of the built-in ssh2 client: a project connects whenever `ssh <its destination>` connects from your terminal (your `~/.ssh/config` including `Match`/`Include`/`ProxyCommand`, `known_hosts`, keys, agent, jump hosts; OpenSSH 8.4 or newer; Windows through WSL). Every Claude Code and pi session shares one login per host until it has been idle for 4 hours (plugin option `login_idle` / `SSH_REMOTE_LOGIN_IDLE`). When ssh needs to ask (a new host, a password, a key passphrase) a desktop dialog asks (plugin option `desktop_prompts`; `kdialog`, `zenity`, `ssh-askpass`, or `osascript` on macOS), and without a desktop the error tells you to run `ssh-remote login <project>` once in a terminal; failures say exactly what is wrong (unknown or changed host key, passphrase, password, rejected keys, unreachable host).
- Adding a project now checks the login and the directory: `remote add` and `ssh-remote add` connect like `connect`, a directory that does not exist on a reachable host is not saved (the host's home and a likely alternative are named), and an unreachable host or a login that needs you keeps the project saved with the reason; `remote edit` of ssh or directory is checked the same way.
- A state directory set explicitly with `SSH_REMOTE_STATE_DIR` now wins over the one found through `CLAUDE_PID`. The `bash` tool returns stdout and stderr in their exact order.

### Fixed

- None.

[Unreleased]: https://github.com/arbitropy/cc-ssh-remote/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/arbitropy/cc-ssh-remote/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/arbitropy/cc-ssh-remote/compare/0.2.0...v0.2.1
[0.2.0]: https://github.com/arbitropy/cc-ssh-remote/commits/v0.2.0
