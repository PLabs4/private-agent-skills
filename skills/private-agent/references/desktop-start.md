# Install the PLabs private agent

Open the project in Cursor, Codex or Claude Code. For OpenClaw, use the workspace shown by `openclaw agents list --json`. Send this message in that agent's chat.

> Install the PLabs private agent skill from https://github.com/PLabs4/private-agent-skills/tree/mainnet/skills/private-agent into this agent. Install its dependencies and run its doctor.

The agent needs Node.js 22 or later, npm and access to GitHub on the device that runs its tools. To connect a public wallet, also install the [Binance Agentic Wallet skill](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet) and its `baw` CLI on that device.

## Install from a terminal

Run this in the project or OpenClaw workspace, then select your client.

```sh
npx skills add https://github.com/PLabs4/private-agent-skills/tree/mainnet/skills/private-agent
```

| Client | Installer target | Directory relative to the workspace |
| --- | --- | --- |
| Cursor | `cursor` | `.agents/skills/private-agent` |
| Codex | `codex` | `.agents/skills/private-agent` |
| Claude Code | `claude-code` | `.claude/skills/private-agent` |
| OpenClaw | `openclaw` | `skills/private-agent` |

In the installed directory, run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/setup.mjs doctor
```

For all four clients sharing a workspace, run the following from the workspace root. Cursor and Codex use the same files.

```sh
(
  set -eu
  npx --yes skills@1.9.0 add https://github.com/PLabs4/private-agent-skills/tree/mainnet/skills/private-agent --skill private-agent -a cursor codex claude-code openclaw --copy -y
  for dir in .agents/skills/private-agent .claude/skills/private-agent skills/private-agent; do
    npm --prefix "$dir" ci --ignore-scripts --no-audit --no-fund
    node "$dir/scripts/setup.mjs" doctor
  done
)
```

Doctor should report a supported Node version, an empty list of missing dependencies, and `verified` for both wallet runtime files. Open a new chat in the target client and ask it to run doctor and show the installed directory. If you upgrade, keep the wallet, matching unlock file and journals outside the skill directory. Run `address --account 0` with the original wallet paths after the upgrade and compare the address before using funds.

## Use the wallet in your local agent's chat

**You** — “Sign in and connect my Binance wallet.”

**Agent** — Shows the official pairing code or sign-in link. After you approve it in the Binance app, it checks the connected BSC address.

**You** — “Create a new private account.”

**Agent** — Creates the wallet locally and shows account 0's receiving address. If you have an existing wallet, ask the agent to reopen it and show its address instead.

**You** — “Show my confirmed spendable private USDT, pending USDT and reserved USDT.”

**Agent** — Reads the account's balance on BNB Smart Chain mainnet (chain ID 56). A new account may have zero spendable funds.

| Action | Message to send |
| --- | --- |
| Shield | “Preview shielding 10 USDT from my connected wallet. Show the fee and how much private USDT I will receive.” |
| Swap | “Quote buying BNB with 0.10 private USDT on PancakeSwap.” After the buy settles, say “Check my confirmed spendable private BNB and quote selling that amount for USDT.” |
| Unshield | “Check my confirmed spendable private USDT. Preview withdrawing that amount to my connected public wallet and show the net payout.” |

Review each quote or preview before confirming. A deposit or sale can credit less than its input. Pending and reserved amounts are unavailable for a new spend.

## Predict

The skill reads the PLabs project API key below and sends it directly to Predict in the `x-api-key` header. You can start with a market search immediately. Signing orders and authorizing wallet actions still happen on your device.

```text
PREDICT_API_KEY=pred_sk_ae1a691b3540f414b4a452e1d74a50ae0a2a4bd2484940c0
```

**You** — “Find the BTC 4 hour up or down market and show its closing time and available outcomes.”

**You** — “Quote buying YES on the selected market with 1.50 private USDT.”

**You** — “Check my confirmed sellable YES shares on that same market and quote selling that amount.”

The sell uses the confirmed position for the specific market, outcome and settlement pool. The agent shows the price, quantity, fees and expiry before you confirm. [Predict authentication](https://dev.predict.fun/trading/authentication)

For transaction receipts, recovery and CLI examples, see the [wallet and trading guide](client-acceptance.md).
