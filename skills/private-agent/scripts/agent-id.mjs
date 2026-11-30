import {execFileSync} from 'node:child_process'
import {getAddress, isAddress, toHex, zeroAddress} from 'viem'
import {check, config} from './local.mjs'
import {call, rpc} from './protocol.mjs'

export function baw(parts) {
  let raw
  try { raw = execFileSync('baw',[...parts,'--json'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000,maxBuffer:5_000_000}) }
  catch (e) {
    if (e.code === 'ENOENT') throw new Error('Install the official Binance Agentic Wallet Skill and its baw CLI.')
    if (typeof e.stdout !== 'string' || !e.stdout.trim().startsWith('{')) {
      throw new Error('Official baw did not respond. Check its wallet session and the original request.')
    }
    raw=e.stdout
  }
  const response=JSON.parse(raw)
  check(response.success === true,'Official baw rejected the request ('+String(response.error?.code || 'unknown')+'): '+
    String(response.error?.message || 'Check the wallet application.').slice(0,220))
  return response.data
}

export async function agentIdStatus(expectedAddress) {
  check(baw(['wallet','status'])?.status === 'CONNECTED', 'Connect the official Binance Agentic Wallet first.')
  const entries = baw(['wallet','address'])?.addresses
  const bsc = Array.isArray(entries) ? entries.filter(row => String(row.binanceChainId) === '56') : []
  check(bsc.length === 1 && isAddress(bsc[0].address) && bsc[0].address !== zeroAddress,
    'The connected Binance wallet must report one BSC address.')
  const address = getAddress(bsc[0].address)
  if (expectedAddress !== undefined) {
    check(isAddress(expectedAddress) && getAddress(expectedAddress) === address,
      'The connected BSC wallet differs from the transaction wallet.')
  }
  const [chain, checkpoint, head] = await Promise.all([
    rpc('eth_chainId', []), rpc('eth_getBlockByNumber', [toHex(config.checkpoint.number), false]),
    rpc('eth_getBlockByNumber', ['finalized', false]),
  ])
  check(BigInt(chain) === 56n && checkpoint?.hash === config.checkpoint.hash &&
    /^0x[0-9a-f]+$/i.test(head?.number) && BigInt(head.number) >= BigInt(config.checkpoint.number),
    'Cannot verify the finalized BSC network for Agent ID.')
  const balance = await call(config.agentIdContract, 'balanceOf(address) view returns (uint256)', [address], head.number)
  return {chainId:56, address, contract:config.agentIdContract, checkedBlock:Number(BigInt(head.number)), eligible:balance > 0n}
}

export async function requireAgentId(expectedAddress) {
  const status = await agentIdStatus(expectedAddress)
  check(status.eligible, 'The connected BSC wallet has no confirmed Agent ID. Claim it in the Binance App under Wallet > Agent ID.')
  return status.address
}
