# 用 OpenClaw 对话验收币安钱包和 PERC20

日常安装和测试请先看[private-agent 命令行安装指南](desktop-start.zh-CN.md)。本手册供需要检查链上回执、产出 note 和故障恢复的测试人员使用。

已安装两个 Skill 的用户可以从下面这句话开始。初次安装 private-agent 请从第 1 节开始。本手册的转账和交易使用 BNB Smart Chain 主网（chain ID 56），app-dev 提供测试服务。文中的金额仅供演示，执行前选定自己的预算。

## 在聊天中生成隐私收款地址

在 **Open Dashboard → Chat** 发送下面这句话。

> 用 PERC20 给我一个隐私收款地址。已有钱包就用原来的；首次使用就帮我在这台 Mac 上生成解锁文件、创建钱包。只发给我账户 0 的地址。

OpenClaw 会在获准执行本机工具的会话里调用 PERC20。首次使用时，钱包程序需要一个解锁文件。助手可以按你的授权用系统随机数直接创建这个文件，只把它的**路径**传给钱包程序。已有钱包要用原来匹配的解锁文件；有备份待恢复或找到多套钱包时，先选定原钱包目录和文件路径。解锁内容、种子和密钥始终留在本机。备份整个钱包目录及交易日志，并分开保管配套解锁文件。

| 你想做什么 | 可以直接发给 OpenClaw | 怎样判断成功 |
| --- | --- | --- |
| 查看已有收款地址 | “显示我的 PERC20 隐私账户 0 的收款地址，只查看。” | 返回账户 0 的完整 `perc1…` 地址；重复查询与上次一致。找不到钱包时提示准备或恢复钱包 |
| 取得第二个测试地址 | “在同一个 PERC20 钱包里，显示账户 1 的隐私收款地址。” | 返回另一个 `perc1…` 地址，再查账户 0 仍是原地址 |
| 核对重开后的钱包 | “只查看我之前使用的 PERC20 账户 0 和 1，分别显示收款地址。” | 两个地址与上次一一相符 |

生成地址在本机完成，币安钱包可以稍后连接，也无需 BNB、Predict API Key 或链上确认。两个账户共用一份钱包备份。只要本机工具已就绪，这三步都能在桌面对话里完成。

## 1. 在目标工作区安装 private-agent

按[命令行安装指南](desktop-start.zh-CN.md)选择工作区，安装私有钱包 Skill、锁定依赖并运行 `doctor`。Cursor、Codex、Claude Code 和 OpenClaw 的参数及安装目录见该指南。下文以 OpenClaw 对话为例。公开钱包操作使用另外安装的币安官方 Skill。[币安官方说明](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet)

## 2. 连接币安钱包，准备可选服务

| 何时需要 | 你可以这样说或这样做 | 通过条件 |
| --- | --- | --- |
| 查看公开余额、从币安钱包入金或提现到原地址 | “检查我的币安钱包。如果本机尚未登录，显示官方扫码链接和配对码，等我在 App 确认后，再核对 BSC 地址。” | 在币安 App 核对配对码，桌面等验证完成并返回 `CONNECTED` 和你预期的公开 EVM 地址 |
| 准备公开合约交易 | 在币安 App 的 **Agentic Wallet 管理 → Settings → Developer Mode** 开启后，发“检查我能否预览 BSC 合约交易”。 | 官方钱包设置和本次预览符合你的限额与审批方式 |
| 查看 Predict 市场或准备 Predict 订单 | 在本机安全配置中填入自己的 Predict API Key，再说“帮我找跟阿森纳相关的预测，按 24 小时成交额排”。附录 A.3 有配置位置。 | 卡片列出事件、主要选项、观察时间和可否报价。请只在本机输入 API Key |
| 体验已登记的 Pancake 资产 | “展示 CAKE/USDT 的交易对和登记状态。” | 卡片显示正确的代币合约、池与登记状态。首次登记其他 ERC20 才涉及运营方权限 |

后续的查询、入金、隐私转账、提现和买卖都在同一对话中发起。涉及资金时先核对预览或报价，再明确确认该笔操作。

## 3. 首次运行的只读检查

在客户端逐条发下面的请求。展开工具记录，确认公共钱包操作调用了 `baw`，隐私余额、隐私订单或卡片调用了本地 `private-agent`。有多个同名代币时，给出 BSC 合约地址。

| 可以直接发给 OpenClaw | 应见到 |
| --- | --- |
| “用官方钱包查 BSC 的 BNB、USDC、USDT。再查隐私账户 0 这三种资产的可用、待确认和已预留金额。” | 公开余额属于该 EVM 地址；每项隐私余额都有 `spendable / pending / reserved`、扫描高度和最终高度 |
| “展示我的本地交易面板。只看账户 0，每页 5 项。” | 显示该账户的本地记录、每笔的状态和分页；可以接着说“下一页” |
| “展示 Pancake 的 CAKE/USDT 交易对详情，只查看。” | 代币、pair 与两池地址、区块、储备、参考价、两腿各自的提出费率、登记状态 |
| “展示 Predict 市场 29929，给我 YES 和 NO 的买一、卖一和挂单数量，只查看。” | 问题、状态、到期时间、规则来源、盘口更新时间、费率和 outcome token ID；当前有卖单才有卖一 |
| “检查测试 Relayer 的 Pancake 和 Predict 支持。” | `pancake preflight` 返回 `tokenRoutesReady: true` 与匹配的多资产池；`predict preflight` 返回共享 USDT 池、Session、份额池及 sponsor |

卡片由 Skill 生成 Markdown。想要原始字段或自行绘制的客户端使用 `--format json`。面板覆盖当前钱包目录内所有账户的本地交易和报价；其他设备的日志、外部转入以及钱包中的独立公开交易，分别通过其备份、余额扫描或官方钱包历史核对。文件最后写入时间是本地更新时间。查询面板不会推动在途订单。

第一次交易前，在本地核对以下信息。

- 币安钱包公开地址应和手机 App 一致，网络为 BSC 56。请助手用币安官方钱包逐项核对 BNB、USDC、USDT 的余额。只用应用显示的已连接地址作为本轮的资金来源和最终提现目的地。
- 在对话中说“检查我当前币安钱包的 BSC Agent ID 交易资格”。助手调用 `private-agent agent-id`，展示 BSC 地址、资格和核验区块。首次交易需要 `eligible: true`。若为 `false`，在币安 App 的“钱包 → Agent ID”领取，等链上确认后再查。余额、持仓和普通报价可以直接查看。
- 基础 USDT 池是 `0xC4DD42046Cac5D8AD01Edba145bDa39280165808`，Pancake 与 Predict 共用该池。CAKE 的隐私产出去多资产池 `0x1b5387f8307a7a114e44ae981dc5131dcbfe9248`，Predict 的份额去 ERC-1155 池 `0xd4611dE793C7c3615DFb21F9471635E1dB47ab7d`。
- 先定本轮本金、滑点与 gas 预算，留出公开授权和入金需要的 BNB。入金和提现都可能扣池费，`pending`、`reserved` 也不能用于新订单。后面示例的 0.10、1.50 USDT 指报价输入；若刚入金的就是该金额，先查账户净可用额再报价。

可以把这句话发给桌面助手作为本轮起始指令：“公开钱包用币安 Wallet Skill。凡是我说用隐私余额购买、卖出或下注，请走 PERC20 的 Pancake 或 Predict 命令和测试 Relayer。先只报价，我确认本次 ID、金额和滑点后再执行。” 工具记录中，公开授权和入金应出现 `baw contract-call`，隐私生态报价应出现 `private-agent pancake` 或 `private-agent predict`。若预览显示将直接从公开钱包兑换，返回重选资金来源。

## 4. 基础资金全流程

“查账户 0 的隐私 USDT 余额，包括转账找零”会汇总该账户各派生地址下的 note，无需手动登记地址。账户 1 和每种资产独立核算。助手应分别展示可用、待确认、已预留金额以及索引高度。历史数据不完整时显示查询错误，稍后可以重试。

先让助手核对公开 BSC 地址和账户 1 的隐私收款地址。助手为每笔新操作生成 ID，同一笔操作重试时沿用原 ID。给公共钱包准备足够的输入资产和公开授权、入金所需 BNB。首次本地出证会下载并校验较大的证明文件。

| 步骤 | 发给 OpenClaw 的示例 | 执行与验收 |
| --- | --- | --- |
| Shield | “从我连接的币安钱包把 0.10 USDT 入金到隐私账户 0，先给我预览。” | 预览列出代币、入金池、金额和费用。需要 ERC20 授权时先核对精确额度，再确认入金预览；各步执行后可查交易哈希 |
| 确认入金 | “查询这笔入金及账户 0 的 USDT 隐私余额。” | 先看到成功回执，再看隐私余额从“待确认”变为“可用”，此时才可继续花费 |
| Transfer | “从账户 0 给账户 1 的隐私地址转 0.04 USDT，由 Relayer 代付，先展示净到账。” | USDT、USDC 的代付手续费从输入扣除。确认后查看账户 1 的净到账、账户 0 的余额与找零 |
| Unshield | “把账户 1 可用的这笔 USDT 提回我原来的币安 EVM 地址，先展示地址、金额和费用。” | 以账户 1 的实际可用量决定金额。确认后提交并核对成功回执、公开 USDT 余额变化与净额 |
| 多资产基础回归 | 用 USDC、BNB 分别重复上述三步 | USDC 和 USDT 隐私精度 6 位；BNB 为 8 位。BNB 的 transfer 由公开钱包出 gas，unshield 支持代付，最终收到原生 BNB |

钱包只返回订单号或聊天中断时，发“按原操作 ID 查进度和链上哈希”。助手可从币安原订单找回哈希，再核对隐私余额和已预留的 note。

## 5. Pancake 多资产和基础路由

先确认账户 0 有足够的 **spendable USDT**。CAKE 的已登记合约为 `0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82`。当前设计支持 USDT 直接配对的 Pancake V2，BNB 走 WBNB 单资产池，其他适配且已登记的 ERC20 走多资产池。

1. 发“展示 CAKE/USDT 交易对。用 0.10 隐私 USDT 买 CAKE，滑点最多 1%，只报价”。核对输入池为基础 USDT、输出为多资产池，`multi=true`，以及 `minReceive`、`dustWei` 和过期时间。卡片储备价和这笔交易的可执行报价可以不同。
2. 检查金额、手续费、最少收到量、合约地址后，明确说“确认这笔 ID 和 digest，按报价执行”。Pancake 的买和卖都由测试 Relayer 提交。记录原 `requestId`、`swap` 交易哈希和成功回执。超时先查询原 ID。
3. 等买入状态 `settled`、产出 note 路径深度 32，查 CAKE 隐私持仓。卖出测试用**实际可用数量**，即便报价估算值更大也取持仓值。发“用我刚收到且已可用的 CAKE 换回 USDT，滑点最多 1%，先报价”。核对后单独确认这笔卖单，等回池再查询。
4. 卖出后应有基础 USDT 池的产出 note，原 CAKE 减少。按第 4 节的 `unshield` 用新的提现 ID 提回原公共钱包。记录现金 note 的再次支出和最终净额。
5. 再用 WBNB 对照一次。省略 `--token` 即使用 USDT/BNB 单资产池。两条路由应给出不同的输出池；未登记的新合约先看卡片，普通报价应给出待登记提示，管理员链上 nonce 不应由本次只读查询改变。

**可选的首次登记用例。** 有真实直连 V2 pair、公开精度为 6 至 18 位、尚未登记的合约才适用。核对地址、管理员主网费用、6 位隐私精度及 50 bps 提出费。授权登记的运营客户端才在原始买入报价上加 `--register`。登记完成并读到最终确认区块后生成报价。若提示等待最终确认，以原 ID、不带登记参数重试。买入仍需另外确认报价 digest。登记服务的单次转账差额探测不能保证任意时刻的双向成交。

## 6. Predict 买入、卖出和现金提现

先在桌面对话中说“检查当前 Predict 可交易的市场类型”。`predict preflight` 的 `routes` 列出 Relayer 已公布的通道。普通盘、NegRisk 多选盘、收益型二元盘、收益型 NegRisk 多选盘均使用同一份隐私 USDT。卡片会显示所选类型。两类收益型市场分别使用对应的份额池，查仓和卖出时沿用买入的市场和方向。通道尚未开通时仍可看卡片；正式报价还会核验链上合约和新池的索引状态。

1. 发“帮我找跟比特币相关的预测，按最近 24 小时成交额排”。可以继续说“只看能用隐私 USDT 买的”“按累计成交额排”或“换成单个盘口排名”。发“展开第一个，给我所有选项、规则和买一卖一”。核对事件截止时间、市场隐含概率的观察时间和买入方向。若某项标记为仅浏览，可以查看详情和原因。
2. 入金或检查账户 0 的隐私 USDT。发“买这个事件的第二项，用 1.50 隐私 USDT，滑点最多 1%，先给报价”。核对题目、方向、费用、全额成交的最低收到量、可能部分成交和有效期。买单扣除现金池提出费后至少需要 **1 USDT**。列表 15 分钟有效，过期后从新展示的事件和选项重新选择。
3. 确认本次买单 digest。Skill 恢复本地临时地址，测试 Relayer 负责资金解屏蔽、开仓以及需要的 EIP-7702 链上执行；用户进程向 Predict 官方订单簿提交签名订单。记录 `order.id`、签名订单 `order.hash` 和实际成交的 `matchTxHashes`。签名订单哈希不能当作 BscScan 交易凭证。
4. 用同一笔订单跟踪到结算、回池以及确认根。发“查我刚买的这个方向有多少可卖份额”。Skill 用所选市场和方向定位份额池与 token ID。核对持仓返回的池地址与买单的 `terms.sharesPool` 一致。成交或部分成交后的一次回池可能同时产生现金和份额两类 note。
5. 发“用我在这个市场实际可卖的 YES 份额换回 USDT，先报价格、数量和费用”。确认市场、方向和数量后单独执行。保存卖出的成交与关仓哈希、到账 USDT 和剩余份额。原买单数量、报价理论产出和实际可卖数量可能不同。
6. 等卖出回池 note 的 32 层 Merkle 路径通过，再从**共享基础 USDT 池**提回原币安钱包。最后比对公共资产实际净增和隐私资产变动。回池与提现是两笔不同操作。

## 7. 保存证据和恢复中断

| 观察到的状态 | 如何处理 | 通过条件 |
| --- | --- | --- |
| 只查看、只报价、报价过期 | 查看面板和原报价；过期且未提交时用新 ID 重新报价 | 查看不签名、不登记、不下单；过期 digest 被拒绝 |
| 基础交易已上链，余额仍 pending | 等 Indexer 和 cranker 确认；查询同一账户 | note 变为 spendable，金额能与池费、找零对账 |
| 生态交易已提交，客户端断开 | 重开同一钱包目录和账户，用原 ID 查询；用户已授权继续时用相应的 `resume` | 原请求和哈希可恢复；不会多一笔本金支出 |
| Predict 有部分成交或已明确拒单 | 查看原订单与已成交量；若需退出，明确要求后用 `predict refund --id 原ID`，持续跟踪原订单 | 以场所最终状态和链上现金/份额回池为准；未决订单保持未决 |
| 找到成交哈希，暂缺结算或确认根 | 分别检查订单、关仓/兑换回执和 note 路径；路径未出时保留原日志 | 每张实际产出都有 pool、units、交易哈希、position、anchor 及深度 32；再次支出的原 note 标记为 spent |
| 面板声明有不可读记录 | 核对当前钱包目录、owner-only 权限和备份 | 保留原记录，其他条目仍可查询；不得将读取失败解释成零余额 |

### 桌面端常见停点

| 表现 | 在哪里核对 |
| --- | --- |
| 菜单栏有图标，聊天没回复 | **Open Dashboard → Chat**；检查本地 Gateway 已连接，Model Setup 内的模型测试成功。终端可用 `openclaw status` 辅助诊断 |
| Skill 显示 ready，但回答只是一段说明 | 打开该条回复的工具记录，检查是否有读取 Skill 和执行命令。使用当前本地 Agent 的 host exec；只批准本次所需调用，再发“实际调用两个 Skill，只展示余额和记录” |
| 桌面对话返回的账户 0 与终端不同 | 检查当前 Gateway、Agent 工作区和两个 PERC20 路径。重开本地 Gateway 和新会话。地址一致后再入金 |
| 手机确认了，桌面仍然未连接 | 等待原 `auth verify` 返回并再查 `wallet status`。过期时从 `auth signin` 重新取码，核对当前 macOS 用户与钥匙串授权 |
| 能查 Pancake，Predict 卡片却返回 401 | 在同一执行设备做安装自检，核对凭据来源。更新实际生效的私密输入项，开新会话再查官方市场卡片 |
| 行情可读，但场所明确拒单或盘口深度不足 | 保存拒单或流动性检查结果；若已锁定资金，按原交易 ID 查询，在明确要求退出时按退款流程恢复。成交验收以实际成交和回池回执为准 |
| 报价、链上回执或路径暂时查不到 | 查原 request ID、订单 ID 和哈希；记录最后阶段及扫描高度。经用户确认执行的原交易可继续 resume，单纯查询用 status。未知广播期间保留原日志和钱包 |

每轮可保存一份局部验收表，列出客户端和两个 Skill 版本、链 ID、账户编号、操作 ID、代币合约或市场与方向、输入和净额、报价 digest、Relayer 请求 ID、链上交易哈希、订单号、产出 note 数量及路径深度。基础余额用 `balance --evidence`，生态回执用 `pancake status` 或 `predict status`。含完整 commitment、nullifier 和用户交易关联的明细留在本机。真实成交、分叉回归、只读市场快照应分别标注。

官方接口的市场规则与限价含义可从原始资料核对。[Predict 市场与类别](https://dev.predict.fun/concepts/markets) · [Predict 官方盘口](https://dev.predict.fun/api/markets/get-market-orderbook)

## 附录　安装与工程复核命令

本节供首次手动安装、定位错误或复核工具记录时使用。对话里已提交的操作用原 ID 查询。用新 ID 再次确认并执行会发起新交易。

### A.1 运行环境

在实际执行 Skill 的主机运行 `node --version`、`npm --version`。钱包 Skill 支持 Node 22 及以上，本次使用 Node 24。需要币安钱包签名时，按官方要求准备 `baw`，在同一环境运行 `baw --version`。[币安官方说明](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet)

### A.2 核对本地入口

按[命令行安装指南](desktop-start.zh-CN.md)完成安装。在该工作区运行以下示例。OpenClaw 使用下列路径，其他 Agent 将第一行的相对目录替换为指南表中对应的安装目录。

```sh
PERC20_SKILL_DIR="$PWD/skills/private-agent"
private-agent() { node "$PERC20_SKILL_DIR/scripts/perc20.mjs" "$@"; }
private-agent help
```

OpenClaw 可用 `openclaw gateway call skills.status --params '{"agentId":"main"}' --json` 核对实际 `workspaceDir`、`eligible` 和 `missing.bins`。其他 Agent 在对应工作区的新会话中执行自检。若终端与 Agent 的结果不同，分别核对执行主机、Node 路径和钱包配置。

### A.3 钱包路径和可选凭据

使用默认新钱包时，客户端在明确请求创建后执行 `init`，由程序生成解锁文件。恢复旧钱包时，将原钱包目录和配套解锁文件的路径传给该次 `address --account 0`，核对地址后，再按用户选择保存。在终端维护自定义路径时，可使用下列两个 Skill 专属配置项。变量值应为已核实的绝对路径。

```sh
openclaw config set skills.entries.private-agent.env.PERC20_WALLET_DIR "$PERC20_WALLET_DIR"
openclaw config set skills.entries.private-agent.env.PERC20_PASSWORD_FILE "$PERC20_PASSWORD_FILE"
```

在同一执行设备开新会话，重查账户 0。Predict 的可选凭据在本地 Gateway 的 Skill API Key 栏填写。使用 Mac 节点且凭据未传入时，可在该 Mac 运行 `node "{baseDir}/scripts/setup.mjs" predict-key` 打开私密输入框，再通过市场查询验收。已有进程环境变量优先于本地文件。[OpenClaw 桌面 Skill 配置](https://docs.openclaw.ai/platforms/mac/skills)

### A.4 只读检查

```sh
private-agent network --asset USDT
private-agent pancake preflight
private-agent predict preflight
private-agent dashboard --page 1 --limit 5
private-agent pancake pair --token 0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82
private-agent predict market --market 29929
```

### A.5 基础资金流程

`PUBLIC` 是已核对的 BSC 公开地址，`RECIPIENT` 是接收账户的隐私地址。金额和 ID 均需替换为自己的验收记录。

```sh
private-agent prepare --id base-in-01 --operation shield --asset USDT --amount 0.10 --account 0 --from "$PUBLIC"
private-agent wallet-preview --id base-in-01
# 仅在确认官方预览后执行。每个需要签名的步骤重复预览、执行与核对。
private-agent wallet-execute --id base-in-01
private-agent reconcile --id base-in-01
private-agent balance --asset USDT --account 0

private-agent prepare --id base-pay-01 --operation transfer --asset USDT --amount 0.04 --from "$PUBLIC" --to "$RECIPIENT" --account 0 --sponsored
private-agent relay --id base-pay-01
private-agent reconcile --id base-pay-01
private-agent balance --asset USDT --account 1

private-agent prepare --id base-out-01 --operation unshield --asset USDT --amount "$WITHDRAW_AMOUNT" --from "$PUBLIC" --to "$PUBLIC" --account 1 --sponsored
private-agent relay --id base-out-01
private-agent reconcile --id base-out-01
```

### A.6 Pancake 买卖

使用该笔订单返回的 digest、实际可用数量及原订单 ID。每次真实执行前均需获得该笔确认。

```sh
CAKE=0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82
private-agent pancake buy --id pc-buy-01 --token "$CAKE" --amount 0.10 --slippage-bps 100
private-agent pancake execute --id pc-buy-01 --quote "$BUY_DIGEST"
private-agent pancake status --id pc-buy-01
private-agent pancake resume --id pc-buy-01
private-agent pancake position --token "$CAKE"
private-agent pancake sell --id pc-sell-01 --token "$CAKE" --amount "$AVAILABLE_CAKE" --slippage-bps 100
private-agent pancake execute --id pc-sell-01 --quote "$SELL_DIGEST"
private-agent pancake resume --id pc-sell-01
private-agent balance --asset USDT --account 0
```

### A.7 Predict 买卖

在桌面对话中，OpenClaw 从当前卡片取得列表和选项编号。复核时可用以下命令查看同一结果；`SEARCH_REF` 来自搜索返回的 `ref`，`ITEM` 和 `CHOICE` 取用户所选的展示编号。

```sh
private-agent predict search --query 阿森纳 --alias Arsenal --format json
private-agent predict event --search "$SEARCH_REF" --item "$ITEM"
private-agent predict buy --search "$SEARCH_REF" --item "$ITEM" --choice "$CHOICE" --amount 1.50 --id pred-selection-01
```

已有确切市场 ID 的集成也可以直接指定盘口。使用该笔报价返回的 digest、实际可用数量及原订单 ID。每次真实执行前均需获得该笔确认。

```sh
private-agent predict market --market "$MARKET_ID"
private-agent predict buy --id pred-buy-01 --market "$MARKET_ID" --outcome YES --amount 1.50 --slippage-bps 100
private-agent predict execute --id pred-buy-01 --quote "$PRED_BUY_DIGEST"
private-agent predict status --id pred-buy-01
private-agent predict resume --id pred-buy-01
private-agent predict position --token "$YES_TOKEN_ID"
private-agent predict sell --id pred-sell-01 --market "$MARKET_ID" --outcome YES --amount "$AVAILABLE_SHARES" --slippage-bps 100
private-agent predict execute --id pred-sell-01 --quote "$PRED_SELL_DIGEST"
private-agent predict resume --id pred-sell-01
private-agent balance --asset USDT --account 0
```
