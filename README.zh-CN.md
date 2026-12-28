# cc-ssh-remote

[English](README.md)

这是一个 Claude Code 插件，让 Claude 可以直接处理**已保存的远程 SSH 项目**。Claude Code 自带的 `Read`、`Edit`、`Bash` 等工具仍然只作用于本机；本插件另外提供一个 MCP 服务器（`ssh`），包含远程的 `read`、`write`、`edit`、`bash`、`grep`、`glob` 工具、按项目的指令文件和记忆、`readonly`/`confirm` 守卫，以及一个 `ssh-remote` 命令行工具。连接使用你自己的 OpenSSH，所以 `~/.ssh/config`、密钥、agent 和跳板机的行为与终端里一致。

项目目录（`ssh-remote-config.json`）和项目记忆与 pi 扩展 [pi-ssh-remote](https://github.com/arbitropy/pi-ssh-remote) 共用：在一边保存的项目，另一边也能用。两者都基于 [ssh-remote-core](https://github.com/arbitropy/ssh-remote-core)。

## 安装

```sh
claude plugin marketplace add arbitropy/cc-ssh-remote
claude plugin install ssh-remote@cc-ssh-remote
```

需要 Node.js 20+ 和 OpenSSH 8.4+。远程服务器需要 Bash、SFTP 和 GNU `timeout`。使用本地副本时：`claude plugin marketplace add /path/to/cc-ssh-remote`。

会话开始时没有任何连接。先保存一次项目（让 Claude 来做，或输入 `!ssh-remote add 名称 SSH 目录 [备注...]`），之后 Claude 用 `remote(action="connect", name=...)` 连接它。

## 连接是怎么工作的

`ssh-remote` 使用你自己的 OpenSSH：只要在终端里 `ssh <该项目的目标>` 能连上，项目就能连上（同样的 `~/.ssh/config`、`known_hosts`、密钥、agent 和跳板机）。当 ssh 需要问你什么（信任新主机、密码、密钥 passphrase）时，桌面对话框会询问；没有桌面时会停下来，并提示你在终端里运行一次 `ssh-remote login <项目>`。同一个登录由所有会话共享（Claude Code 终端应用、Paseo、无头运行、pi），空闲 4 小时后才会结束（设置 `login_idle` / `SSH_REMOTE_LOGIN_IDLE`）。

- **要求：** OpenSSH 8.4 或更新（`ssh` 在 `PATH` 中）；Linux 或 macOS（Windows 请用 WSL）。Linux 桌面需要一个对话框程序：`kdialog`、`zenity` 或 `ssh-askpass`（优先使用你自己的 `SSH_ASKPASS`）；macOS 使用 `osascript`。
- **设置：** `login_idle`（插件选项或 `SSH_REMOTE_LOGIN_IDLE`，例如 `30m`，默认 `4h`）、`desktop_prompts`（插件选项，或 `SSH_REMOTE_DESKTOP_PROMPTS=false`：从不弹对话框）、`state_dir`（见下）、`SSH_REMOTE_SSH_CONFIG`（用 `-F` 传给 ssh 的配置文件，代替 `~/.ssh/config`；OpenSSH 读配置时不看 `$HOME`）。
- **登录：** `ssh-remote login 名称` 在终端里登录并共享该登录；`ssh-remote logout [名称]` 结束某个项目的登录或全部登录。`forget` action 也会结束该项目主机的登录。
- **项目的 ssh 字段** 只接受 `-p`、`-l`、`-i`、`-J`（以及 `-o ProxyJump=...`）；其他选项请写进 `~/.ssh/config`。密钥路径必须是绝对路径或以 `~/` 开头。
- **添加时会检查登录和目录：** `add`（工具 action 以及 `ssh-remote add`）会像连接一样登录并查找目录。主机可达但目录不存在时不会保存，并给出主机的 home 和可能的替代目录；主机不可达或登录需要你操作时，项目仍会保存，并说明需要做什么。修改 ssh 或目录的 `edit` 也以同样方式检查。
- 主机密钥变化时总是被拒绝，不会发送任何内容。
- 旧的 `ssh-remote-known-hosts.json` 中已信任的主机会被自动接受一次（之后 OpenSSH 会把它们记入 `known_hosts`）。

## 与 pi 共用的项目目录

插件读写与 pi-ssh-remote 相同的项目目录和项目记忆。状态目录取插件选项 `state_dir`、`SSH_REMOTE_STATE_DIR`、`PI_CODING_AGENT_DIR` 中第一个已设置的，否则为 `~/.pi/agent`。如果 pi 使用了非默认的 `PI_CODING_AGENT_DIR`，请把 `state_dir` 设为该目录。每个项目的记忆在其中的 `ssh-remote-memories/projects/NAME.json`。

## 工具

除 `remote` 外，所有远程工具都必须带 `project`，且该项目必须已在本会话连接，或属于下文所述会自动重连的项目。没有 focus，每次调用都要指明项目；Claude Code 自带的 `Read`/`Bash` 等仍然只作用于本机。

- `remote`：列出、连接、断开、状态、切换目录、记忆、复制、端口转发、结束共享登录、添加（保存并连接）、编辑、删除项目。
- `read`、`edit`、`write`：远程文件（带行号，可用 `offset`/`limit`；原子写入；精确字符串替换）。
- `bash`：在项目目录运行命令。读文件内容请用 `read`（保留开头，可用 `offset` 翻页），不要用 `bash` 的输出。`timeout` 单位为毫秒（默认 120000，最大 3600000，即 1 小时，更大的值会被截为最大值）；可选的 `stdin_file` 把本机文件（最大 50 MB）流式送入命令的标准输入，例如 `psql -f -` 的 SQL，无需内联到命令里；不带它时标准输入立即结束（EOF），读标准输入的命令不会卡住。
- `grep`、`glob`：用 ripgrep 搜索内容（遵守 `.gitignore`；回退的 `grep -r` 跳过 `.git` 和 `node_modules`），用 fd 或 find 按 glob 搜索文件（跳过 `.git` 和 `node_modules`）。

连接时会返回该项目的指令文件（从项目目录到 `/` 的每个目录，按顺序取第一个 `AGENTS.override.md`/`AGENTS.md`/`AGENTS.MD`、第一个 `CLAUDE.md`/`CLAUDE.MD` 和第一个 `GEMINI.md`/`GEMINI.MD`，存在时都会加载，最外层目录在前）和记忆。Claude 应在整个会话期间保持连接（连接是池化的）：重新连接一个指令和记忆都没有变化的项目时，只返回一行 `unchanged since HH:MM UTC`，不再重发。

### 重启后自动重连

Paseo、`claude --resume`、`/mcp` 等会在对话进行中重启 MCP 服务器，新服务器没有任何连接。如果某次调用指明了一个已保存但未连接的项目，而该项目在本次对话中用过（之后也没有被断开），服务器会自动连接它；其他项目仍需先 `connect`。这次调用的结果以 `[remote] Reconnected NAME (...) (used earlier in this conversation).` 开头，后面是与 connect 相同的内容；并发的调用只会连接一次。连接丢失且自动重连失败的项目也以同样方式重连，除非你或 Claude 主动断开了它。重启后的服务器通过读取对话记录（transcript，路径由 `SessionStart` 钩子提供）得知对话用过哪些项目：只沿当前分支读取，所以回退或分叉后被放弃的分支不计入；它会在最近一次 `connect`/`chdir`/重连结果所示的工作目录重连。失败的调用，以及之后被断开、forget 或删除的项目都不算。

插件只有一个 `SessionStart` 钩子（`ssh-remote session-start`，对所有来源生效）：记录对话记录的路径；会话被清除或恢复时（`/clear`，以及在运行中的会话里执行 `/resume`）重置插件（断开所有连接，然后从恢复的对话中重连用过的项目）；Claude Code 压缩对话后通知服务器，在每个已连接项目的下一个结果里再次附带它的指令和记忆（连接本身不受影响）；并给 Claude 一条规则作为上下文：对已保存的远程项目使用本插件的工具，工具缺失或持续失败时告诉用户（在终端应用里 `/mcp` 可以重新连接），不要用 Bash 里的 `ssh` 或 `scp` 绕过。

## 守卫（guard）

守卫由服务器强制执行，并通过 Claude Code 的审批对话框询问：`readonly` 拒绝 `write`/`edit`，对不能证明只读的 `bash` 先询问；`confirm` 对每次 `write`、`edit`、`bash` 都询问。拒绝或无法回答都视为拒绝，因此无头的 `-p` 运行会拒绝受守卫的调用。内嵌 Claude Code 的宿主（例如 Paseo）会自动取消这些对话框，所以受守卫的调用在那里会被拒绝；错误信息会说明对话框被取消，而不是用户拒绝。这类宿主请使用较宽松的 guard（`ssh-remote edit NAME guard=`）。无人应答的对话框默认 120 秒超时，可用 `SSH_REMOTE_ELICITATION_TIMEOUT_MS` 调整。

## 命令行

插件的 `bin/` 在 Claude Code 的 Bash 工具 PATH 中，可在会话里输入 `!ssh-remote list|add|edit|remove|memory|login|logout|status`（`ssh-remote help` 查看用法）。在会话内它使用与该会话服务器相同的状态目录；用 `edit` 修改 guard 会立即对运行中的会话生效。

## 状态栏

可选：服务器会在插件数据目录里写一个固定位置的启动脚本，可把 `statusLine` 命令设为它，显示形如 `ssh: prod● staging○`（守卫用 `(ro)`/`(confirm)` 标记）：

```json
"statusLine": {"type": "command", "command": "~/.claude/plugins/data/ssh-remote-cc-ssh-remote/statusline.sh"}
```

## 启动诊断

插件数据目录可用时，服务器会在其中的 `startup.log`（`~/.claude/plugins/data/ssh-remote-cc-ssh-remote/startup.log`）追加 `start`、`listen`、`ready`、`deferred` 行，包含时间、pid、父进程 pid、Claude Code 会话 id、版本、自进程启动起的 `uptime_ms` 以及各步骤耗时（毫秒）。启动慢会表现为 `start` 行的 `uptime_ms` 很大；握手一直没完成则没有 `ready` 行。文件超过 400 行时只保留最后 200 行。

## 开发

    npm install               # ssh-remote-core 暂时来自 ../ssh-remote-core（file:），之后固定为 git tag
    npm run build             # 把 plugin/src 打包为 plugin/dist/{server,cli,askpass-helper}.mjs，并提交结果
    node_modules/ssh-remote-core/harness/mock-env.sh up
    env -u CLAUDE_PID npm test
    node_modules/ssh-remote-core/harness/mock-env.sh down

`plugin/dist/` 会提交到仓库（安装插件无需构建），测试会检查它是否是最新的。`test/MANUAL-TESTS.md` 是模拟环境覆盖不到的内容的检查清单。`test/harness/claude.sh` 用脚本化的假模型，对模拟主机运行真实的 `claude`，见 `test/harness/README.md`。

MIT 许可。
