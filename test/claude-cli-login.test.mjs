// The ssh-remote CLI's add, edit, login and logout (plugin/bin/ssh-remote) against the mock sshds
// (node_modules/ssh-remote-core/harness/mock-env.sh up): checks of the login and the directory, prompts answered through the
// desktop dialog stand-in or a pseudo-terminal, and the login shared with other processes. Moved from ssh-remote-core's
// openssh.test.mjs, which tested the Claude Code CLI. Each test uses its own state and runtime directories, so no master outlives it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createOpenSsh } from "ssh-remote-core/ssh/openssh";
import { parseSshCommand } from "ssh-remote-core/ssh/config";
import { exitMasters, MOCK, probe, SSH_CONFIG } from "../node_modules/ssh-remote-core/harness/ssh-helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const up = (await probe(2231)) && (await probe(2232)) && (await probe(2233));
const t = (name, options, fn) => {
  if (typeof options === "function") { fn = options; options = {}; }
  // Every test starts on the mock config; those that need another one name it in the CLI's environment.
  return test(name, { skip: up ? options.skip ?? false : "mock sshds are not up (node_modules/ssh-remote-core/harness/mock-env.sh up)" }, (context) => { process.env.SSH_REMOTE_SSH_CONFIG = SSH_CONFIG; return fn(context); });
};

const temps = [];
const transports = [];
const tmp = (prefix) => { const dir = mkdtempSync(join(tmpdir(), prefix)); temps.push(dir); return dir; };
after(async () => {
  for (const transport of transports) { await transport.logoutAll().catch(() => {}); transport.dispose(); }
  for (const dir of temps) { exitMasters(dir); rmSync(dir, { recursive: true, force: true }); }
});
const scratch = join(MOCK, "hosts", "bench", "app", `tmp-cli-login-${process.pid}`);
if (up) { mkdirSync(scratch, { recursive: true }); after(() => rmSync(scratch, { recursive: true, force: true })); }

/** A stand-in for the desktop dialog: logs `kind`, answers from a file ("decline" = exit 1; for host keys anything else = yes). */
function dialog() {
  const dir = tmp("dialog-");
  const answer = join(dir, "answer");
  const log = join(dir, "log");
  const program = join(dir, "dialog.sh");
  writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${log}'\nprintf '%s\\n' "$2" >> '${log}.prompts'\na=$(cat '${answer}')\n[ "$a" = decline ] && exit 1\n[ "$1" = hostkey ] && echo yes || printf '%s\\n' "$a"\n`, { mode: 0o755 });
  const set = (value) => writeFileSync(answer, value);
  set("decline");
  return { program, set };
}

/** A config with one alias per case, each with its own known_hosts file. */
function aliasConfig(blocks) {
  const dir = tmp("cfg-");
  const file = join(dir, "config");
  writeFileSync(file, blocks.map(({ alias, port = 2231, key = "client", knownHosts = [], extra = "" }) => {
    const hosts = join(dir, `${alias}.known_hosts`);
    writeFileSync(hosts, knownHosts.length ? `${knownHosts.join("\n")}\n` : "");
    return `Host ${alias}\n  HostName 127.0.0.1\n  Port ${port}\n  User ${process.env.USER ?? execFileSync("id", ["-un"]).toString().trim()}\n  IdentityFile ${key.startsWith("/") ? key : `${MOCK}/keys/${key}`}\n  IdentitiesOnly yes\n  IdentityAgent none\n  UserKnownHostsFile ${hosts}\n  GlobalKnownHostsFile /dev/null\n${extra}\n`;
  }).join(""));
  return { file, hostsFile: (alias) => join(dir, `${alias}.known_hosts`) };
}
const hostLine = (name, port) => { const [type, blob] = readFileSync(join(MOCK, "keys", `host_${name}.pub`), "utf8").trim().split(/\s+/); return `[127.0.0.1]:${port} ${type} ${blob}`; };

const CLI = join(root, "plugin", "bin", "ssh-remote");
const built = existsSync(join(root, "plugin", "dist", "cli.mjs"));
/** A CLI environment: own state and runtime directories, the mock ssh config, short logins, and no desktop unless asked. */
function cliEnv(extra = {}) {
  const state = tmp("cli-state-");
  const xdg = tmp("cli-xdg-");
  return { state, xdg, env: { PATH: process.env.PATH, HOME: join(MOCK, "home"), XDG_RUNTIME_DIR: xdg, SSH_REMOTE_STATE_DIR: state, SSH_REMOTE_SSH_CONFIG: SSH_CONFIG, SSH_REMOTE_LOGIN_IDLE: "90s", ...extra } };
}
const cli = (env, args) => spawnSync(CLI, args, { encoding: "utf8", env, input: "", timeout: 60_000 });
const catalogOf = (state) => { const file = join(state, "ssh-remote-config.json"); return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).projects : {}; };
/** Runs the CLI with a pseudo-terminal as stdin, stdout and stderr; returns { status, output }. */
function inTerminal(env, args) {
  const code = "import os,pty,sys,json\nargv=json.loads(sys.argv[1]); env=json.loads(sys.argv[2])\npid,fd=pty.fork()\nif pid==0:\n    os.execvpe(argv[0],argv,env)\nout=b''\nwhile True:\n    try: d=os.read(fd,4096)\n    except OSError: break\n    if not d: break\n    out+=d\n_,st=os.waitpid(pid,0)\nprint(json.dumps({'status':os.waitstatus_to_exitcode(st),'output':out.decode('utf8','replace')}))";
  const run = spawnSync("python3", ["-I", "-c", code, JSON.stringify([CLI, ...args]), JSON.stringify(env)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

t("ssh-remote add without a terminal: checks the login and the directory and says what it found", { skip: built ? false : "not built" }, async () => {
  const { env, state, xdg } = cliEnv();
  const ok = cli(env, ["add", "bench", "mock-bench", "~"]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "Saved remote project bench (ssh mock-bench, ~). The login and the directory work; ask Claude to connect it (remote connect bench).\n");
  assert.equal(catalogOf(state).bench.cwd, "~");
  const missing = cli(env, ["add", "gone", "mock-bench", "/nonexistent-dir/nothing-like-it"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, new RegExp(`^ssh-remote: Directory /nonexistent-dir/nothing-like-it does not exist on gone \\(its home is ${userInfo().homedir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\. Not saved; ask the user which directory to use\\.`));
  assert.equal("gone" in catalogOf(state), false);
  const port = await new Promise((resolve) => { const server = createServer().listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
  const down = cli(env, ["add", "down", `ssh -p ${port} 127.0.0.1`, "~"]);
  assert.equal(down.status, 0);
  assert.match(down.stdout, /^Saved down, but could not reach it now: ssh: connect to host 127\.0\.0\.1 port \d+: Connection refused\. Check that the host is on and reachable\.\n$/);
  assert.ok("down" in catalogOf(state));
  // an unknown host with nothing to ask on: saved, with what the user has to do
  const cfg = aliasConfig([{ alias: "h-cli-new" }]);
  const unknown = cli({ ...env, SSH_REMOTE_SSH_CONFIG: cfg.file }, ["add", "fresh", "h-cli-new", "~"]);
  assert.equal(unknown.status, 0);
  assert.match(unknown.stdout, /^Saved fresh\. Connecting needs the user: fresh's host key is not in your known_hosts and there is no desktop here to ask you\. Run `ssh-remote login fresh` in a terminal/);
  assert.equal(readFileSync(cfg.hostsFile("h-cli-new"), "utf8"), "");
  // with a desktop dialog the same add asks, and OpenSSH records the key
  const d = dialog();
  d.set("yes");
  const desktop = cli({ ...env, SSH_REMOTE_SSH_CONFIG: cfg.file, DISPLAY: ":99", SSH_REMOTE_DIALOG: d.program }, ["add", "fresh2", "h-cli-new", "~"]);
  assert.match(desktop.stdout, /^Saved remote project fresh2 /, desktop.stderr);
  assert.equal(readFileSync(cfg.hostsFile("h-cli-new"), "utf8").trim(), hostLine("prod", 2231));
  // SSH_REMOTE_DESKTOP_PROMPTS=false switches the dialog off
  const off = aliasConfig([{ alias: "h-cli-off" }]);
  const refused = cli({ ...env, XDG_RUNTIME_DIR: tmp("cli-xdg-"), SSH_REMOTE_SSH_CONFIG: off.file, DISPLAY: ":99", SSH_REMOTE_DIALOG: d.program, SSH_REMOTE_DESKTOP_PROMPTS: "false" }, ["add", "off", "h-cli-off", "~"]);
  assert.match(refused.stdout, /no desktop here to ask you/);
  exitMasters(xdg);
});

t("ssh-remote edit checks a changed ssh or directory like the plugin's edit", { skip: built ? false : "not built" }, async () => {
  const { env, state, xdg } = cliEnv();
  const saved = () => catalogOf(state).bench;
  writeFileSync(join(state, "ssh-remote-config.json"), JSON.stringify({ version: 2, projects: { bench: { ssh: "ssh mock-bench", cwd: scratch } } }));
  // a missing directory on a reachable host reverts the edit: it is never written
  const missing = cli(env, ["edit", "bench", "cwd=/nonexistent-dir/x"]);
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, `ssh-remote: Directory /nonexistent-dir/x does not exist on bench (its home is ${userInfo().homedir}). Not saved; ask the user which directory to use.\n`);
  assert.equal(saved().cwd, scratch);
  // an edit that changes neither ssh nor directory needs no login
  const note = cli(env, ["edit", "bench", "note=a", "box"]);
  assert.equal(note.stdout, `Updated remote project bench (ssh mock-bench, ${scratch}; a box).\n`);
  assert.equal(cli(env, ["edit", "bench", "cwd=~"]).stdout, "Updated remote project bench (ssh mock-bench, ~; a box).\n");
  assert.equal(saved().cwd, "~");
  // a host that cannot be reached keeps the edit and says so
  const port = await new Promise((resolve) => { const server = createServer().listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
  const down = cli(env, ["edit", "bench", `ssh=ssh -p ${port} 127.0.0.1`]);
  assert.equal(down.status, 0);
  assert.equal(down.stdout, `Updated remote project bench (ssh -p ${port} 127.0.0.1, ~; a box). Could not reach it now: ssh: connect to host 127.0.0.1 port ${port}: Connection refused. Check that the host is on and reachable.\n`);
  assert.equal(saved().ssh, `ssh -p ${port} 127.0.0.1`);
  // a login that needs the user keeps the edit too
  const cfg = aliasConfig([{ alias: "h-cli-edit" }]);
  const login = cli({ ...env, SSH_REMOTE_SSH_CONFIG: cfg.file }, ["edit", "bench", "ssh=h-cli-edit"]);
  assert.equal(login.status, 0);
  assert.match(login.stdout, /^Updated remote project bench \(ssh h-cli-edit, ~; a box\)\. Connecting needs the user: bench's host key is not in your known_hosts and there is no desktop here to ask you\./);
  assert.equal(saved().ssh, "ssh h-cli-edit");
  exitMasters(xdg);
});

t("ssh-remote login and logout: needs a terminal, shares the login, ends one or all", { skip: built ? false : "not built" }, async () => {
  const { env, state, xdg } = cliEnv();
  writeFileSync(join(state, "ssh-remote-config.json"), JSON.stringify({ version: 2, projects: { bench: { ssh: "ssh mock-bench", cwd: "~" }, staging: { ssh: "ssh mock-staging", cwd: "~" } } }));
  const noTerminal = cli(env, ["login", "bench"]);
  assert.equal(noTerminal.status, 1);
  assert.match(noTerminal.stderr, /^ssh-remote: ssh-remote login asks its questions in the terminal: run it yourself in a terminal/);
  const first = inTerminal(env, ["login", "bench"]);
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /Logged in to bench \(.*@127\.0\.0\.1:2233\)\. Claude Code and pi sessions share this login until it has been idle for 90 seconds\./);
  assert.match(inTerminal(env, ["login", "bench"]).output, /Already logged in to bench\./);
  const parsedBench = parseSshCommand("ssh mock-bench");
  const watcher = createOpenSsh({ controlDir: join(xdg, "ssh-remote"), sshConfigFile: SSH_CONFIG });
  transports.push(watcher);
  assert.equal(await watcher.isLoggedIn(parsedBench), true, "the CLI's login is a shared one");
  // add in a terminal uses ssh's own prompts and finds the login up
  assert.match(inTerminal(env, ["add", "bench2", "mock-bench", "~"]).output, /Saved remote project bench2 /);
  assert.match(cli(env, ["logout", "bench"]).stdout, /^Ended the shared login for bench \(.*\)\.\n$/);
  assert.equal(await watcher.isLoggedIn(parsedBench), false);
  assert.match(cli(env, ["logout", "bench"]).stdout, /^There was no shared login for bench\.\n$/);
  inTerminal(env, ["login", "bench"]);
  inTerminal(env, ["login", "staging"]);
  assert.equal(cli(env, ["logout"]).stdout, "Ended 2 shared logins.\n");
  assert.equal(cli(env, ["logout"]).stdout, "Ended 0 shared logins.\n");
  exitMasters(xdg);
});
