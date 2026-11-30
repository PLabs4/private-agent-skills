import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {check, config} from './local.mjs'
import {assetState, call} from './protocol.mjs'
import {setTimeout as sleep} from 'node:timers/promises'

const registeredScale = (token, at) => call(config.ecosystem.multiAssetPool,
  'scaleOf(address) view returns (uint256)', [token], at)

export async function registrationSnapshot(token, cash, authorized, {
  scaleAt = registeredScale, register = ensureAssetRegistered,
  freshCash = () => assetState('USDT'), wait = () => sleep(1000), attempts = 15,
} = {}) {
  if (await scaleAt(token, cash.at) > 0n) return cash
  check(authorized, 'Token is not registered on the multi-asset pool. Explicit approval to register this address is required before using pancake buy --register.')
  const receipt = await register(token)
  for (let i = 0; i < attempts; i++) {
    const finalized = await freshCash()
    if (finalized.at !== cash.at && await scaleAt(token, finalized.at) > 0n) return finalized
    if (i + 1 < attempts) await wait()
  }
  throw new Error('Registration accepted' + (receipt.txHash ? ' (' + receipt.txHash + ')' : '') +
    '. Waiting for a finalized BSC block. Retry the original quote without --register.')
}

export async function ensureAssetRegistered(token) {
  const url = config.ecosystem.assetRegistrar
  check(typeof url === 'string' && url.startsWith('https://'), 'Asset registrar is not configured')
  const secret = await registrarSecret()
  const response = await fetch(url.replace(/\/$/, '') + '/register', {
    method: 'POST', redirect: 'error',
    headers: {authorization: `Bearer ${secret}`, 'content-type': 'application/json'},
    body: JSON.stringify({token}),
    signal: AbortSignal.timeout(90_000),
  })
  const text = await response.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = null }
  check(response.status !== 503, 'Registration service or transfer simulation unavailable. Inspect the current on-chain registration before retrying.')
  check(response.ok, 'Asset registrar rejected the request (HTTP ' + response.status + '). Check eligibility, credentials and the original registration.')
  check(body?.token?.toLowerCase() === token.toLowerCase() && /^[1-9][0-9]*$/.test(body.scale) &&
    (!body.txHash || /^0x[0-9a-f]{64}$/i.test(body.txHash)), 'Unexpected registration receipt')
  return body
}

async function registrarSecret() {
  if (process.env.ASSET_REGISTRAR_TOKEN) return process.env.ASSET_REGISTRAR_TOKEN.trim()
  const file = process.env.ASSET_REGISTRAR_TOKEN_FILE || path.join(os.homedir(), '.perc20', 'asset-registrar.token')
  let stat
  try { stat = await fs.lstat(file) } catch { check(false, 'The operator must configure a BSC asset registrar credential for first registration') }
  check(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0, 'Use an owner-only regular registrar credential file')
  return (await fs.readFile(file, 'utf8')).trim()
}
