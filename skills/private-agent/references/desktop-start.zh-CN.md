# PERC20 private-agent 命令行安装指南

在运行 Agent 的设备上使用终端。准备 Node.js 22 或更高版本（验证使用 Node 24）、npm 和 npx。首次安装要能下载 ZIP 和公开 npm 依赖。这个 ZIP 只包含 PERC20 Skill。使用币安钱包连接或签名时，另按币安官方指南准备钱包 Skill 和 `baw`。[币安官方安装说明](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet)

## 选择工作区和 Agent

先进入目标工作区。Cursor、Codex 和 Claude Code 使用要打开的项目根目录。OpenClaw 可用 `openclaw agents list --json` 查目标智能体的 `workspace`，默认 main 工作区通常是 `~/.openclaw/workspace`。以下都是项目级安装。[Skills CLI 支持的 Agent](https://github.com/vercel-labs/skills/blob/main/docs/agents.md)

| Agent | `AGENT` | 安装目录（相对当前工作区） |
| --- | --- | --- |
| Cursor | `cursor` | `.agents/skills/private-agent` |
| Codex | `codex` | `.agents/skills/private-agent` |
| Claude Code | `claude-code` | `.claude/skills/private-agent` |
| OpenClaw | `openclaw` | `skills/private-agent` |

## 安装并自检

**已有钱包升级。** `--copy` 会先清理目标 Skill 目录。默认钱包和日志在 `~/.perc20/openclaw/`，默认解锁文件在 `~/.perc20/openclaw.unlock`，均在安装目录之外。若自定义钱包、解锁文件、Predict 凭据或本地修改放在表中的任一目标目录里，先将其备份到该目录之外，并将自定义路径指回保存的位置。停下使用该钱包的操作，记下原账户 0 地址。安装后在相同设备和用户下用原路径只读核对地址，再继续交易。

在要打开的项目根目录执行。这条命令和币安 Skill 一样，直接指向仓库里的 Skill 目录，不指定某一个 Agent。

```sh
npx skills add PLabs4/private-agent-skills/skills/private-agent
```

首次会话里，Agent 在 Skill 目录安装依赖并自检。

自检应显示 `skillVersion: "0.3.0"`、`nodeSupported: true`、`missingDependencies: []`，两个钱包运行文件均为 `verified`。首次安装可显示钱包或 Predict 凭据 `missing`；准备公开钱包操作时再核对 `baw: "ready"`。在目标 Agent 开新会话，发送“实际运行 private-agent 自检，报告 Skill 路径、版本和运行文件校验结果”。若宿主使用远程执行或容器，请在该执行环境安装并复核。

**同一工作区供多个 Agent 使用时**，可一次选择四个目标。Cursor 与 Codex 共用一个目录，另外两个目录各安装一次依赖。工作区不同则分别在各自工作区使用上面的单目标命令。

```sh
(
  set -eu
  SKILLS_URL='https://agent.plabs.online/agent/private-agent-0.3.0-r1.zip'
  npx --yes skills@1.9.0 add "$SKILLS_URL" --skill private-agent -a cursor codex claude-code openclaw --copy -y
  for dir in .agents/skills/private-agent .claude/skills/private-agent skills/private-agent; do
    npm --prefix "$dir" ci --ignore-scripts --no-audit --no-fund
    node "$dir/scripts/setup.mjs" doctor
  done
)
```

## 首次使用

- **已有钱包**可在 Agent 中说“沿用原钱包，只查账户 0 的隐私收款地址”。把结果与原地址比对。钱包或解锁文件找不到时，提供原来的文件路径。有交易日志或旧备份时先恢复原钱包。
- **只浏览 Predict** 时，在运行 Skill 的进程中配置 `PREDICT_API_KEY`，或用 `PREDICT_API_KEY_FILE` 指向本人可读的私有文件。OpenClaw 可复用其密钥设置。换 Agent 后在新会话重新自检，密钥只在实际执行设备的密钥输入处填写。用“搜索与比特币相关的 Predict 市场，只展示行情”做只读验证。[Predict 官方凭据说明](https://dev.predict.fun/faqs)
- **隐私余额与交易**可在 Agent 中说“显示账户 0 的隐私余额和本地交易面板，只查看”。当前配置连接 BSC 主网（56）。需要核对入金、转账、提现和生态交易时，完整手册在已安装目录的 `references/client-acceptance.zh-CN.md`。
