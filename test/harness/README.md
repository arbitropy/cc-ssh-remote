# cc-ssh-remote test harness

The mock sshds, keys, ssh config, fixtures and `isolate.sh` come from ssh-remote-core's shared harness
(`node_modules/ssh-remote-core/harness/`, see its README: `mock-env.sh up|down|status|env|reset-state|flow|prod-sum|logout-all`).
This directory holds what is specific to Claude Code.

## Claude Code driver

    node_modules/ssh-remote-core/harness/mock-env.sh up
    FAKE_SCRIPT=test/harness/flows/bug-flow.fake.json test/harness/claude.sh -p go --dangerously-skip-permissions \
      --output-format stream-json --verbose < /dev/null > $MOCK_ROOT/out/cc-flow.jsonl

`claude.sh` runs the real `claude` with `--plugin-dir <repo>/plugin` in the mock env: `HOME` is the mock home
(ssh aliases), `CLAUDE_CONFIG_DIR=$MOCK_ROOT/claude-config` (never `~/.claude`; `.claude.json` is pre-seeded with
onboarding done, dark theme and `$MOCK_LOCAL_PROJECT` trusted), `SSH_REMOTE_STATE_DIR=$MOCK_STATE_DIR`,
`ENABLE_CLAUDEAI_MCP_SERVERS=false`, cwd `$MOCK_LOCAL_PROJECT`, wrapped in `isolate.sh` (`MOCK_ISOLATE=0` skips it).
Auto-update, telemetry and non-essential traffic are switched off.

It always uses a fake model: `FAKE_SCRIPT=<json>` is required (exit 2 with a usage message otherwise; real-model runs are
not part of this script). `fake-anthropic.mjs SCRIPT OUTDIR [PORT]` is a scripted Anthropic Messages endpoint started
on a free port with its request log in `$MOCK_ROOT/out/fake-<timestamp>`; `claude.sh` exports
`ANTHROPIC_API_KEY=sk-ant-fake` and `ANTHROPIC_BASE_URL`, pre-approves the key, and stops the server on exit. Script
format: `{"steps":[{"tool":"<full tool name>","input":{...}} | {"text":"..."}, ...]}`; every main-loop request consumes
the next step (an array runs several tool calls in one turn), side requests get a short text, and when the steps run
out the model answers "done". Plugin tools are named `mcp__plugin_ssh-remote_ssh__<tool>`.

After `mock-env.sh flow` and a bug-flow run, with the `prod` (guard readonly) and `staging` projects saved in
`$MOCK_STATE_DIR` (`plugin/bin/ssh-remote add ...`, which checks the login and the directory, so run it under
`eval "$(node_modules/ssh-remote-core/harness/mock-env.sh env)"` and a temp `XDG_RUNTIME_DIR`, then `mock-env.sh logout-all`;
with `SSH_REMOTE_STATE_DIR=$MOCK_STATE_DIR`), `check-flow.sh` prints the short HEADs of `flow/origin.git`, `local/project` and
`hosts/staging/flow`, says whether all three match, and compares the prod tree against `$MOCK_ROOT/out/prod-before.md5`
(written by `mock-env.sh flow`); exit 0 when everything checks out.

`capture-proxy.mjs` is a transparent logging proxy that records every request body sent to a model endpoint (it was written for pi but works for any HTTP model endpoint).
