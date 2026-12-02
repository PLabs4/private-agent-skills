# Wallet and trading guide

Install the Binance Agentic Wallet skill for the public wallet and the PLabs private agent skill for the privacy account. Open a chat in the same workspace where you installed them. This guide uses BNB Smart Chain mainnet (chain ID 56) with the PLabs production services at app.plabs.online. Funded transactions on this network spend real assets. [Install for Cursor, Codex, Claude Code or OpenClaw](desktop-start.md)

## Open or restore your wallet

**You** — “Show the receiving address for my private account 0. If I have an existing wallet, reopen it. If this is my first wallet, create it on this device.”

**Agent** — Returns the full `perc1…` address. It can generate a local unlock file for a new wallet. To restore a wallet, specify the original wallet directory and matching unlock file by path. If it finds several wallets, select the intended one before proceeding. Back up the wallet directory with its transaction journals and keep the matching unlock file separately. Keep the contents on your device.

**You** — “Show account 1 in that same wallet, then show account 0 again.”

**Agent** — Shows two distinct addresses. After reopening the workspace, each account should return its original address. Creating an address requires no funds or public wallet connection.

## Connect the Binance wallet

1. Say “Sign in and connect my Binance wallet.” Match the official pairing code in the Binance app, approve it and wait for the local agent to report `CONNECTED`. Compare the BSC address with the address in the mobile app.
2. Say “Show my public BNB, USDC and USDT. Then show the confirmed spendable, pending and reserved private balances for account 0.” Public balances come from Binance Agentic Wallet. The private skill scans the selected account through its reported indexed and finalized blocks.
3. Before transacting, say “Check my BSC Agent ID eligibility.” If the address is ineligible, claim the Agent ID in **Binance App → Wallet → Agent ID** and check again after finality. For public contract previews, enable **Agentic Wallet management → Settings → Developer Mode** in the Binance app.
4. Ask “Show the Pancake and Predict preflight checks.” Pancake reports its coordinator, adapter, multi-asset pool and token-route readiness. Predict reports the cash pool, session, share pools, sponsor and available routes. The skill supplies the project key for market access. [Predict setup](desktop-start.md#predict)

## Check the wallet in chat

| Send to your local agent | What to check |
| --- | --- |
| “Show the last five transactions for private account 0.” | The local dashboard shows operations, status, local update times and paging for this wallet. Review another device's journals on that device. |
| “Show the CAKE/USDT pair.” | Check the BSC token contract, asset pools, reserves, observation block, price, exit fees and registration. |
| “Show the YES and NO order books for this Predict market.” | Check the question, outcomes, expiry, rules, fees, book timestamp, prices and depth. A book can have no asks or bids. |
| “Check the amount I can spend from private account 0.” | Use `spendable` for that asset or position. Pending and reserved notes contribute to the total but are unavailable for a new operation. |

## Shield, transfer and unshield

1. Say “Preview shielding 0.10 USDT from my connected Binance wallet into private account 0.” Review the pool, gross amount, fee and net deposit. Keep enough public BNB for the approval and deposit. If the wallet requires an ERC-20 approval, verify the allowance and confirm each official preview separately.
2. Say “Check this deposit and my confirmed spendable private USDT.” A successful public receipt comes first. Wait for the wallet to verify the note's path against a confirmed root before spending it.
3. To test a private transfer, first check account 1's receiving address. Say “Preview transferring 0.04 private USDT from account 0 to that address, with sponsored gas. Show the net amount.” Confirm the prepared transfer. Compare account 1's net receipt and account 0's remaining notes and change.
4. Say “Check account 1's current confirmed spendable private USDT. Preview withdrawing that amount to my connected public wallet. Show the recipient, fee and net payout.” Confirm this withdrawal and check both its successful receipt and the public wallet's net balance increase. A zero spendable amount ends the flow.
5. For USDC or BNB, repeat with that asset and its own pool. USDT and USDC use six private decimals and BNB uses eight. A private BNB transfer uses public wallet gas. Sponsored unshielding returns native BNB to the public recipient.

Each new operation has its own ID. If a submission times out, ask for the status of the original ID. The first local proof downloads and verifies the circuit files.

## Swap on PancakeSwap

1. Ask “Show the CAKE/USDT pair. Quote buying CAKE with 0.10 private USDT at up to 1% slippage.” Verify the exact BSC token, input and output pools, estimated output, minimum received, dust and expiry. The order should use private USDT. CAKE uses the registered multi-asset route. WBNB and USDC use their dedicated pools.
2. After reviewing the quote, confirm its ID and digest. Track the same request through the Relayer and check the swap receipt. Once settled, check the CAKE position and its confirmed 32-level note path.
3. Ask “Check how much private CAKE I can sell right now. Quote selling that amount for USDT at up to 1% slippage.” Confirm the new sell quote and check the USDT received in the cash pool. For WBNB, ask for the current spendable private BNB.
4. To withdraw the proceeds, query the account's current spendable private USDT again and preview withdrawing that amount to the connected public wallet. Review and confirm the separate withdrawal.

For another registered ERC-20, check the exact contract and the direct Pancake V2 USDT pair first. First registration is an operator action. It requires a supported token with 6–18 public decimals, approval of the published costs and finality before quoting. The registration flow uses six private decimals and a 50 bps exit fee. An authorized operator can request `--register` on the initial quote and retry the original ID after finality. Read-only pair inspection and ordinary quotes do not register a token.

## Buy, sell and withdraw on Predict

1. Ask “Find the BTC 4 hour up or down market and show the open outcomes.” Search supports 24-hour or lifetime turnover, individual books and tradable-only filtering. Open the event, check its end time, book depth and rules, then select the exact market and direction. A numbered search selection lasts 15 minutes. Refresh an expired selection before quoting.
2. Ask “Quote buying YES on that market with 1.50 private USDT, at up to 1% slippage.” Check available cash, fees, minimum shares for a full fill, partial-fill terms and expiry. A buy requires at least 1 USDT after the cash pool's exit fee.
3. Confirm the quote ID and digest to execute. The local signer authorizes the Predict session and order. The Relayer handles sponsored chain steps. Track the venue order ID and signed order hash separately from the on-chain match and settlement transaction hashes.
4. Ask “Show my confirmed sellable YES shares on this same market and account.” Match the outcome token and share pool to the buy journal. Standard and NegRisk markets use the standard share pool. Yield-bearing binary and yield-bearing NegRisk markets use their corresponding pools. A partial fill can return both shares and cash.
5. Ask “Quote selling my currently confirmed sellable YES shares on that market. Show the quantity, fees and expected USDT.” Read the position at quote time. Confirm the sell separately and check the fill, settlement receipt, returned USDT and any remaining shares.
6. Once the returned USDT has a confirmed path, ask “Check my current confirmed spendable private USDT. Preview withdrawing that amount to my connected Binance wallet.” Check the net payout after confirming the withdrawal. [Predict authentication](https://dev.predict.fun/trading/authentication)

## Recover an interrupted operation

| Observation | Next action |
| --- | --- |
| A quote expired before submission | Create a fresh quote with a new ID and review its digest. |
| A public receipt succeeded and the note is pending | Check the original ID, Indexer height and confirmed note path. Repeat the balance lookup for the same account. |
| The agent disconnected after submission | Reopen the original wallet and account and request status with the original ID. Use the corresponding `resume` command only when authorized to continue that operation. |
| A Predict order partially filled or was rejected | Check the venue's final order status, filled size and actual returned assets. If the user requests an exit, follow `predict refund --id ORIGINAL_ID` for that same trade. Preserve an unknown result until it can be reconciled. |
| Settlement or root confirmation is missing | Keep the original journal. Check the match and settlement receipts and each output's pool, units, transaction hash, position, anchor and 32-level path. Check that re-spent notes are marked spent. |
| Chat shows a different private address | Compare the agent workspace, account, wallet directory and unlock-file path with the original. Reopen the matching wallet before a deposit. |
| The phone approved but the desktop is waiting | Wait for the original Binance verification, then check wallet status. If the code expired, sign in again and match the new pairing code. |
| Predict returns HTTP 401 | Update the installed skill from GitHub, run doctor and retry a read-only market lookup. The project provides the key. |
| A local journal cannot be read | Check its directory, permissions and backup. Keep the original record and report the read error. |

On OpenClaw, open **Dashboard → Chat**, check Gateway connectivity and inspect the tool record for the installed skill and local CLI. `openclaw status` reports Gateway status. For an acceptance record, save the client and skill versions, chain, account, request IDs, net amounts, receipts and confirmed path depths. Keep detailed note evidence on the executing device. Identify whether a result came from a live transaction, a fork or a read-only lookup.

## CLI reference

From the installed directory on the executing device, run `node scripts/setup.mjs doctor`. Run the following shell function from that same directory to inspect the CLI.

```sh
PERC20_SKILL_DIR="$PWD"
private-agent() { node "$PERC20_SKILL_DIR/scripts/perc20.mjs" "$@"; }
private-agent help
```

For a restored wallet, set `PERC20_WALLET_DIR` and `PERC20_PASSWORD_FILE` to its original absolute paths. Verify `address --account 0` before saving the paths in the client settings. On OpenClaw they can be set under `skills.entries.private-agent.env`. Confirm the connected Binance address before setting `PUBLIC` and the private recipient before setting `RECIPIENT`.

### Read-only checks

Check the network, routes, positions and local journal before quoting.

```sh
private-agent network --asset USDT
private-agent pancake preflight
private-agent predict preflight
private-agent dashboard --page 1 --limit 5
private-agent pancake pair --token 0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82
private-agent predict market --market 29929
```

### Basic funds

Confirm each prepared action before its signing or relay step. Set WITHDRAW_AMOUNT to the decimal spendable value just returned for account 1.

```sh
private-agent prepare --id base-in-01 --operation shield --asset USDT --amount 0.10 --account 0 --from "$PUBLIC"
private-agent wallet-preview --id base-in-01
# Confirm each official wallet preview before executing its step.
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

### PancakeSwap

Set AVAILABLE_CAKE to the decimal spendable value from the position query. Use the digest of each corresponding quote.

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

### Discover a Predict outcome

Use the search ref and the displayed item and choice numbers for the selected event.

```sh
private-agent predict search --query Arsenal --alias "Arsenal FC" --format json
private-agent predict event --search "$SEARCH_REF" --item "$ITEM"
private-agent predict buy --search "$SEARCH_REF" --item "$ITEM" --choice "$CHOICE" --amount 1.50 --id pred-selection-01
```

### Trade an exact Predict market

Use the same market, account and outcome for the buy, position and sale. Set AVAILABLE_SHARES to the decimal spendable value returned for that position. Track status with the original ID and resume only when authorized.

```sh
private-agent predict market --market "$MARKET_ID"
private-agent predict buy --id pred-buy-01 --market "$MARKET_ID" --outcome YES --amount 1.50 --slippage-bps 100
private-agent predict execute --id pred-buy-01 --quote "$PRED_BUY_DIGEST"
private-agent predict status --id pred-buy-01
private-agent predict resume --id pred-buy-01
private-agent predict position --market "$MARKET_ID" --outcome YES
private-agent predict sell --id pred-sell-01 --market "$MARKET_ID" --outcome YES --amount "$AVAILABLE_SHARES" --slippage-bps 100
private-agent predict execute --id pred-sell-01 --quote "$PRED_SELL_DIGEST"
private-agent predict resume --id pred-sell-01
private-agent balance --asset USDT --account 0
```
