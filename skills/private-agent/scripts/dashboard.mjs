import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import {formatUnits} from 'ethers'
import {check, config, walletDir} from './local.mjs'

const filename = /^(intent|trade)-([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})\.json$/
const publicHash = value => /^0x[\da-f]{64}$/i.test(value ?? '') ? value : null
const identifier = value => /^[\w-]{1,180}$/.test(String(value ?? '')) ? String(value) : null
function formatted(units, decimals) {
  return /^\d+$/.test(String(units ?? '')) && Number.isInteger(decimals) && decimals >= 0 && decimals <= 18
    ? formatUnits(BigInt(units), decimals) : null
}

function outputSummary(item, j) {
  const pool = String(item.pool ?? '').toLowerCase()
  const asset = Object.entries(config.assets).find(([,a]) => a.pool.toLowerCase() === pool)
  const shares = pool === config.ecosystem.sharesPool.toLowerCase() ||
    (j.kind?.startsWith('predict-') && pool === j.terms?.sharesPool?.toLowerCase())
  const units = String(item.note?.value_sats ?? '')
  const decimals = asset?.[1].noteDecimals ?? (shares ? 6 : j.terms?.outputNoteDecimals)
  return {asset: asset?.[0] ?? (shares ? (j.outcome || 'SHARES') : j.terms?.output ?? null),
    amount: formatted(units, decimals), units: /^\d+$/.test(units) ? units : null,
    verified: item.path?.depth === 32}
}

function stepSummary(name, step) {
  return {name, status: step.done ? 'finalized' : step.status || (step.attempted ? 'submitted' : 'prepared'),
    hash: publicHash(step.hash), requestId: identifier(step.requestId), walletOrderId: identifier(step.orderId)}
}

function journalRow(j, basic, updatedAt, now) {
  check(typeof j.stage === 'string' && typeof (basic ? j.operation : j.kind) === 'string', 'Unknown journal format')
  const steps = basic
    ? (j.steps ?? []).map((s, i) => stepSummary('wallet-' + (i + 1), s))
    : Object.entries(j.steps ?? {}).map(([name, s]) => stepSummary(name, s))
  if (basic && j.relayState) steps.push(stepSummary('relayer', {requestId: j.relayState.id, hash: j.relayState.hash,
    status: j.relayState.lastStatus ?? j.stage}))
  const notes = Array.isArray(j.notes) ? j.notes : []
  const order = j.order ? {id: identifier(j.order.id), signedHash: publicHash(j.order.hash), status: j.order.status,
    filled: j.order.filled ?? null, filledShares: formatted(j.order.filled,18),
    fillTxs: (j.order.fillTxs ?? []).map(publicHash).filter(Boolean)} : null
  const expiry = j.terms?.expiresAt
  const quoteExpired = j.stage === 'quoted' && Number.isFinite(expiry) && now >= expiry
  return {id: j.id, account: j.account ?? 0, operation: basic ? j.operation : j.kind, stage: j.stage, quoteExpired,
    amount: j.amount ?? null, asset: j.asset ?? j.terms?.input ?? null, token: j.token ?? j.terms?.token ?? null,
    netAmount: basic ? formatted(j.netUnits,config.assets[j.asset]?.noteDecimals) : null,
    feeAmount: basic ? formatted(j.feeUnits,config.assets[j.asset]?.noteDecimals) : null,
    market: j.market ?? j.terms?.market?.market ?? null, outcome: j.outcome ?? null,
    updatedAt, steps, order, verifiedPaths: notes.filter(n => n.path?.depth === 32).length,
    outputNotes: notes.length, outputs: notes.map(n => outputSummary(n,j)),
    refundRequested: j.refundRequested === true}
}

export async function dashboard(args = {}, directory = walletDir, now = Date.now()) {
  const page = Number(args.page ?? 1), limit = Number(args.limit ?? 10)
  check(Number.isSafeInteger(page) && page > 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100,
    'Use --page 1 or later and --limit 1..100')
  check(args.account == null || /^\d+$/.test(args.account) && Number.isSafeInteger(Number(args.account)) && Number(args.account) < 0x80000000,
    'Invalid local privacy account index')
  let entries = []
  try {
    const dir = await fs.lstat(directory)
    check(dir.isDirectory() && dir.uid === process.getuid() && (dir.mode & 0o077) === 0, 'Use an owner-only local wallet directory')
    entries = await fs.readdir(directory, {withFileTypes: true})
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  const rows = [], unreadable = []
  for (const entry of entries) {
    const match = filename.exec(entry.name)
    if (!match) continue
    let file
    try {
      check(entry.isFile(), 'Unexpected entry')
      file = await fs.open(path.join(directory, entry.name), constants.O_RDONLY | constants.O_NOFOLLOW)
      const stat = await file.stat()
      check(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0, 'Unexpected journal permissions')
      const j = JSON.parse(await file.readFile('utf8'))
      check(j.id === match[2], 'Journal ID mismatch')
      if (args.account == null || Number(j.account ?? 0) === Number(args.account))
        rows.push(journalRow(j, match[1] === 'intent', stat.mtime.toISOString(), now))
    } catch { unreadable.push(entry.name) } finally { await file?.close() }
  }
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id) || a.operation.localeCompare(b.operation))
  const counts = Object.create(null)
  for (const row of rows) {
    const status = row.quoteExpired ? 'quote-expired' : row.stage
    counts[status] = (counts[status] ?? 0) + 1
  }
  const pages = Math.ceil(rows.length / limit)
  check(page <= Math.max(pages, 1), 'Page exceeds available pages (' + pages + ')')
  return {view: 'dashboard', source: 'local-journals', chainId: 56, observedAt: new Date(now).toISOString(),
    account: args.account == null ? null : Number(args.account), total: rows.length, counts, page, pages, limit, unreadable,
    rows: rows.slice((page - 1) * limit, page * limit)}
}
