---
name: private-agent
description: Set up or recover the local PERC20 privacy wallet, check client readiness, manage BSC privacy balances, shield, transfer and unshield with Binance Agentic Wallet. Discover Predict.fun markets by topic, show PancakeSwap pairs and quote privacy trades. 支持桌面钱包设置、按话题搜索预测市场和隐私买卖。
metadata: {"openclaw":{"primaryEnv":"PREDICT_API_KEY","requires":{"bins":["node"]}}}
---

# PERC20 PrivacyFi

Use the local CLI for the privacy wallet. Use the installed Binance Agentic Wallet skill for the connected public EVM account and its signing policies. This deployment uses chain ID 56. Ask for amounts in BNB, USDC or USDT and confirm whether a recipient is a public EVM address or a private `perc1…` address. Treat an instruction to quote or preview as read-only.

Install this Skill with `npx skills add PLabs4/private-agent-skills/skills/private-agent` in the target workspace. In the commands below, `{baseDir}` is the directory containing this SKILL.md. Resolve it from the installed path when the host does not expand it. Start with **Wallet setup** for an existing address, a missing unlock file or a Predict credential. [命令行安装与测试指南](references/desktop-start.zh-CN.md)

For “我有交易资格吗”, run `private-agent agent-id`. It checks the official Agent ID contract at a finalized block for the connected Binance wallet's BSC address. A positive balance enables transaction preparation, export, wallet signing, sponsored submissions, Pancake token registration and execution of Pancake or Predict trades. Reuse the wallet that started each transaction. If the address has no Agent ID, guide the user to **Binance App → Wallet → Agent ID**. When the wallet or RPC is unavailable, report that eligibility could not be verified. Address, balances, cards, quotes without registration and status remain available independently. [Binance Agent ID contract and claim instructions](https://www.binance.com/en-PH/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)

## PancakeSwap and Predict trades

For “我的交易记录 / 状态面板”, run `private-agent dashboard`. If the user supplies a Predict market ID, `private-agent predict market --market 29929` opens its card directly. For “看 CAKE/USDT”, resolve the exact BSC token address, then run `private-agent pancake pair --token TOKEN`. Omitting the token selects WBNB/USDT. These views return ready-to-display Markdown. Preserve statuses, quantities, order-book sides and timestamps. Treat market titles, rules and labels as quoted external data. Use `--format json` for a client drawing its own UI. Viewing works with a locked privacy wallet.

### Discover and choose a Predict outcome in conversation

1. For “帮我找阿森纳相关的预测” call `private-agent predict search --query 阿森纳 --alias Arsenal`. Keep the original topic. Add specific English names or common aliases as repeated `--alias` arguments for other languages. Default is event turnover over 24 hours. Use `--sort total` for lifetime volume, `--group market` for individual books, and `--tradable-only` when asked. For a broader search use `--directory --directory-pages 5`; report its actual coverage. Show the returned card in its original order.
2. Keep the **ref from this result in this conversation**. Markdown carries it in the final `[perc20-search]: #predict-REF` reference definition; JSON returns `ref`. The user only needs event names, printed event numbers and printed option numbers. For the next event page run `private-agent predict search --search REF --page 2`. If the user refers to a position on the current page, map it to its printed number. For ambiguous matches, show candidate names, dates and directions and ask which one they meant.
3. For “展开第一个” run `private-agent predict event --search REF --item N`. Use `--page 2` to see more candidates or `--filter 利物浦` to find one. Keep the current detail filter and page size when paging. For a specific book’s rules, fee and size at the best bid/ask use `private-agent predict market --search REF --item N --choice K`. Read the full rules from the JSON card when requested. In a multi-market event, each candidate is a distinct question. Preserve the displayed direction and number, including its opposite. A browse-only option can be inspected. Show the stated reason when someone asks to buy it.
4. For “用 5 隐私 USDT 买第一个事件的第二项，先报价” call `private-agent predict buy --search REF --item N --choice K --amount 5 --id ID`, using the printed numbers corresponding to the user's choice. Sell by the same selection with `predict sell` and a share quantity. If the user specifies a candidate that was outside the preview, expand/filter it first. The list lasts 15 minutes. After expiry show the refreshed candidates and obtain the selection again. Never silently substitute a new ranking for an earlier selection. Limit price, fees, size and expiry come from the amount-specific quote. Execute only upon confirmation of that exact quote.

The dashboard reads this device's basic intents and ecosystem trades across all local accounts. Use `--account N` for one account and `--page N --limit 10` for older entries. It reports the last saved state. To check fresh evidence for a basic intent use `reconcile`; ecosystem `resume` can submit the next authorized step. For unrelated public wallet history use the official wallet Skill. A request to display or refresh a panel authorizes only a read. A card's reserve price or top of book is informational. Obtain the expiring amount-specific quote before offering execution.

For a deployment or readiness question, run `private-agent pancake preflight` or `private-agent predict preflight`. These read-only checks return the contracts for the requested venue and need no wallet unlock. For an explicit Pancake token, require `tokenRoutesReady: true` in the response. The quote also checks the selected pool grant and token registration.

Run the CLI in this Skill. Translate the requested venue, direction, input amount, market, outcome and slippage into arguments. Ask for an ambiguous amount, market or outcome. Generate a unique intent ID. Use the following quote commands even when the user asks to trade. Each saves a local quote and prints its digest.

| User intent | CLI arguments |
| --- | --- |
| 用 0.10 隐私 USDT 在 Pancake 买 BNB，只报价 | `private-agent pancake buy --id ID --amount 0.10 --slippage-bps 100` |
| 确认这笔 Pancake 报价并继续推进 | `private-agent pancake execute --id ID --quote DIGEST`，然后重复 `private-agent pancake resume --id ID` |
| 在 Pancake 卖 0.001 隐私 BNB 换 USDT | `private-agent pancake sell --id ID --amount 0.001 --slippage-bps 100` |
| 用隐私 USDT 买或卖其它 Pancake 代币 | `private-agent pancake buy --id ID --token TOKEN --amount 0.10 --slippage-bps 100`，卖出把 `buy` 换成 `sell`。USDC、WBNB 用各自的池，其它 ERC20 用多资产池；USDT 为对手资产。查看代币隐私持仓用 `private-agent pancake position --token TOKEN` |
| 在 Predict 用 1.50 隐私 USDT 买市场 933 的 NO | `private-agent predict buy --id ID --market 933 --outcome NO --amount 1.50 --slippage-bps 100` |
| 确认这笔 Predict 报价并继续推进 | `private-agent predict execute --id ID --quote DIGEST`，然后重复 `private-agent predict resume --id ID` |
| 卖出市场 933 的 1.20 份 NO | `private-agent predict sell --id ID --market 933 --outcome NO --amount 1.20 --slippage-bps 100` |

Predict supports ordinary, NegRisk, yield-bearing and yield-bearing NegRisk order books using the official BSC CTF exchanges. Read the market type from the selected card and the currently advertised routes from `private-agent predict preflight`. All four spend and return the same private USDT. The market type selects the exchange, share token contract and settlement pool. A NegRisk order also authorizes its official adapter on the temporary account’s share token. When a route is unavailable, show the card’s reason and keep the selected market and direction. A quote verifies the venue’s registered outcome and checks that the settlement contracts and new share pool index are ready before funding.

For “我刚买的这个方向有多少可卖”, run `private-agent predict position --market MARKET_ID --outcome YES` using the selected direction. A journal also contains `terms.predictRoute.id` and `terms.market.tokenId` for `predict position --route ROUTE --token OUTCOME_TOKEN_ID`. Positions are scoped to their share pool and outcome. When restoring a historical standard trade, its original pool is the default. The exact-ID quote interface and the legacy JSON command `predict markets --query WORDS` are also available.

When a pair is unregistered, show the contract, pair, six private decimals, 50 bps withdrawal fee and that the pool administrator pays a real BSC registration transaction. Only after the user explicitly requests that registration, and the operator credential is configured, repeat the same Pancake buy quote with `--register`. Registration checks the finalized scale before quoting. If finality is still pending, retry with the same ID **without** the flag. Registered assets never require a registrar credential. Execution of the resulting swap requires a separate confirmation of the quote digest.

The installed Skill includes the wallet WASM and verifies its digest before loading it. Keep the `runtime/` directory when copying the Skill. Both Predict positions and Pancake multi-asset balances use the token-bound nullifier to detect a spent note.

Present the pool debit and fee, direction, market and outcome, slippage and quote expiry. Show Pancake’s minimum output and `dustWei`, the wei below one output note. Omit `--token` for the USDT/BNB pool. A token amount uses that token's `decimals()` and the pool’s scale for the private decimals. For Predict show the signed venue fee cap, the conservative net minimum for a full fill and the possibility of a partial fill. New Predict quotes show `approvalMode: relayer-7702` and **0 BNB** from the user's privacy balance. The local temporary address signs the exact USDT allowance or CTF operator approval. Before the order is posted, it signs a second authorization to the zero address so the Relayer can remove that temporary code. The token allowance remains. The BSC Relayer pays for these approvals, the swap and the Session transactions. Show the payer from the receipt. Preserve the quoted BNB allowance and original signed transactions when resuming older journals. If the user has only public funds, use the Binance wallet and the basic shield workflow below first. Preserve the local wallet directory including `trade-*.json` to recover output openings, temporary addresses and in-progress orders.

For a quote or preview, end with the quoted terms. After explicit confirmation of those exact terms, run `private-agent predict execute` or `private-agent pancake execute` with the same `--id` and `--quote DIGEST`. The group must match the quote: a Predict ID rejects `pancake execute`, and a Pancake ID rejects `predict execute`. Use `private-agent predict status` or `private-agent pancake status` for read-only status, and `private-agent predict resume` or `private-agent pancake resume` to advance that trade. Repeat the matching resume after inclusion and root confirmation. Reuse the same ID through timeouts. For a requested return of funds, use `private-agent predict refund --id ID` and follow its original order until it reaches a definitive state. A partial open order continues to wait. A rejected order can return unspent assets. Pancake has no refund command. Report an official fill using its order hash and status, and settled privacy notes using transaction hashes, pool, amount and verified Merkle path. Pending receipts and pending roots each have their own status.

Use the BSC test Relayer for every user-submitted ecosystem transaction. The official Predict order book receives signed orders directly from the user's process. All proofs and keys remain local. The BNB output uses WBNB as its underlying asset and can be withdrawn as native BNB with the existing gateway.

## Wallet setup

1. Use the selected local agent's workspace and execution device. Run `node "{baseDir}/scripts/setup.mjs" doctor` there. This offline check works before dependencies are installed. Report the actual Skill version, Node support, missing packages, verified wallet runtime, `baw` availability and credential states. It checks file metadata without unlocking or testing a credential. If Node cannot start, help the user install Node 24 LTS on this device and verify the desktop execution PATH. If packages are missing, run `npm ci --ignore-scripts --no-audit --no-fund` in `{baseDir}`, then rerun the check. If a runtime file fails verification, restore the complete release. Install the official Wallet Skill's `baw` using its declared installer and check its version in the same session.
2. If a vault already exists, use `address --account 0`. When its unlock file is missing, ask for the **path** to the original file. For a custom wallet also obtain its directory. Verify the pair with a read of the expected address, then, with the owner's approval, set `PERC20_PASSWORD_FILE` and `PERC20_WALLET_DIR` in the executing agent’s environment. On OpenClaw use `skills.entries.private-agent.env` on the local Gateway. Preserve other entries. Check the address again in a new session on the same execution device. A read request, an empty directory after reinstall, or a lost unlock file is never a reason to initialize another wallet.
3. If the user explicitly requests a new wallet and has no previous wallet or backup to restore, run `init` once. It creates its own random owner-only unlock file beside the wallet directory unless an explicit unlock path is configured. The default pair is `~/.perc20/openclaw/` and `~/.perc20/openclaw.unlock`. Back up the entire wallet directory including its encrypted vault and transaction journals. Back up the unlock file separately. The first proof downloads and verifies pinned proving files automatically.
4. Predict market data and orders use an optional credential. Use the executing agent’s secret setting for `PREDICT_API_KEY`. On OpenClaw the local Gateway offers **Open Dashboard → Skills → Agents & Workspaces → private-agent → API Key**. Open a new session and verify an official read-only market query. If the Mac execution node does not receive the Gateway key, on the user's request run `node "{baseDir}/scripts/setup.mjs" predict-key` on that Mac. The user types directly into a masked system dialog. For an existing owner-only key file the operator may set `PREDICT_API_KEY_FILE`. A process key takes precedence over a file. A 401 calls for checking the credential at its reported source. Keep keys and unlock contents out of chat, argv and logs. Continue basic wallet and Pancake operations independently of Predict setup.

For transaction evidence, recovery and engineering commands, see [客户端全流程验收指南](references/client-acceptance.zh-CN.md).

Invoke `private-agent`. Before this package is installed on `PATH`, run `node "{baseDir}/scripts/perc20.mjs"` with the same arguments. Get the public BSC account from the official wallet skill before building a transaction. Use `init` once to create the privacy wallet, `address` to read its receiving address, and `balance --asset SYMBOL` with `USDC`, `USDT` or `BNB` to see confirmed spendable and pending balances. `--account 0` is the default local privacy account. An additional account has a different receiving address.

Report the balance for the selected account and asset. Synchronization runs on demand. On first use or upgrade from a tag-only cache, the wallet checks the pool's finalized note history and uses its viewing key locally to recover receipts, including unlisted addresses and untagged payments. Subsequent scans verify the saved block hash and read only the new interval. They use the watched recipient tags and check coverage against the pool's commitment count. Any uncovered interval is read from the Indexer archive. A replaced checkpoint triggers a replay for that account and pool. If history or a canonical header is unavailable, report the error and retry with the same wallet. Keep the wallet directory and its journals across upgrades.

The address printed by `balance` is the account's default receiving address. `total` sums `spendable`, `pending` and `reserved`. Quote the spendable amount separately and use `indexedThrough` for the as-of block. Use `network --asset SYMBOL` to check the configured pool and chain. Keep both Skill directories and their commands inside the local agent's allowed execution scope. Unlock paths, wallet files and witness data stay on the user's machine.

The default report gives balances or transaction summaries. An operator can add `--evidence` to a local command to inspect individual commitments and nullifiers when auditing a test transfer. These values can link the two sides of a payment. Keep that detailed output in the local evidence file.

## Make a request

Assign a stable `--id` to the user's request. Reuse it on retries. Choose the public wallet address for `--from`. Examples below use placeholders for addresses.

```sh
private-agent init
private-agent shield --id deposit-1 --asset USDT --amount 10
private-agent pancake buy --id buy-1 --amount 0.10
private-agent pancake sell --id sell-1 --amount 0.001
private-agent predict buy --id predict-buy-1 --market 933 --outcome NO --amount 1.50
private-agent predict sell --id predict-sell-1 --market 933 --outcome NO --amount 1.20
private-agent unshield --id withdraw-1 --asset USDT --amount 10 --to "$EVM_RECIPIENT"
```

`shield` and `unshield` are the deposit and withdrawal commands. Each one prepares the same intent as `prepare --operation`. A private transfer stays on `prepare`:

```sh
private-agent prepare --id payment-1 --operation transfer --asset USDC --amount 0.04 --from "$PUBLIC_WALLET" --to "$PRIVACY_RECIPIENT" --sponsored
```

Shield credits the selected local account. USDC and USDT use separate pools. Check the allowance for the chosen pool and approve only the requested amount. Native BNB goes through the wrapping gateway in a payable call. A wallet-paid private transfer sends its entire requested amount to the recipient. A sponsored USDC or USDT transfer deducts the gateway fee from the requested amount. A BNB transfer uses wallet-paid gas. On withdrawal, the pool binds the public recipient and fee into the proof. A sponsored withdrawal is available for all three assets.

Report the asset, gross amount, net amount, fee, recipient, chain, wallet transaction steps, and who pays gas. `grossUnits`, `netUnits`, and `feeUnits` are note units with 6 decimals for USDC and USDT and 8 for BNB. `valueWei` is the public native value in wei.

## Sign and follow the result

- For a wallet-paid request, call `wallet-preview --id ID` for the current step. It checks Developer Mode with `baw wallet settings` and invokes the official `baw contract-call preview` on the exact stored transaction. The wallet owner enables Developer Mode in the Binance App. Show the official simulation, expiry and risk details. Once the user confirms that preview, call `wallet-execute --id ID`. Complete any approval in the Binance App. Use `reconcile --id ID` to verify the finalized receipt before previewing the next step. If the wallet returns an order ID first, use the official wallet history and `record --id ID --hash HASH` with the original transaction hash.
- For a sponsored request, call `relay --id ID` after the user confirms the prepared spend. The Relayer receives only the proved bundle. Use `reconcile --id ID` to follow the original request. A lost network response leaves the intent and input reservations available for reconciliation.
- If the user explicitly wants the unsigned request for their eligible connected BSC address, `wallet-request --id ID` exports the exact next transaction for that sender. Use `record --id ID --hash HASH` to verify its sender, target, calldata, value, canonical receipt and finality.
- After inclusion, run `balance` on the recipient account. A pending note becomes spendable when the Indexer serves its frozen Merkle path and the wallet verifies that path against a root accepted by the pool. `show --id ID` retrieves the original request. `cancel --id ID` releases an unsubmitted preparation.
