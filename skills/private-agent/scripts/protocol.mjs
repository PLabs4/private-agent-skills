import * as evm from 'viem'
import {bech32m} from 'bech32'
import {keccak_256} from '@noble/hashes/sha3'
import fs from 'node:fs/promises'
import path from 'node:path'
import {groth16} from 'snarkjs'
import {artifact, check, config, localJournals, plain, save, walletDir} from './local.mjs'
import {encodeWrappedShieldCalldata, encodeNativeEthShieldCalldata, encodeTransferCalldata} from './codec.mjs'

export const asHex = v => typeof v === 'string' ? '0x' + v.replace(/^0x/i, '').toLowerCase() : evm.bytesToHex(Uint8Array.from(v, Number))
const reverse = s => evm.bytesToHex(evm.hexToBytes(asHex(s)).reverse())
const actionFr = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
const tokenField = raw => String(BigInt(raw) % actionFr)
const sameAsset = (got, want) => {
  try { return BigInt(got) === BigInt(want) } catch { return false }
}
const safeAmount = n => n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n
const TAG_DOMAIN = new TextEncoder().encode('PERC.recipientTag.v1')
const NOTES_PAGE = 1000
const BYTES32 = /^0x[\da-f]{64}$/i
const SHIELD_DIVERSIFIER_INDEX = 0
const RECEIVE_DIVERSIFIER_INDEX = 1
/** Same floor as the web wallet: older history from the indexer, newest window from RPC. */
export const BSC_RPC_WINDOW_BLOCKS = (() => {
  const raw = Number(process.env.PERC20_RPC_WINDOW_BLOCKS)
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 9000
})()
const RPC_LOG_CHUNK = 2000
export const NOTE_ADDED_V2_TOPIC = asHex(keccak_256(new TextEncoder().encode(
  'NoteAddedV2(bytes32,bytes32,bytes32,bytes,bytes,bytes32,bytes32)')))

export function rpcFloor(headBlock, windowBlocks = BSC_RPC_WINDOW_BLOCKS) {
  const head = Math.max(0, Math.floor(headBlock))
  const window = Math.max(1, Math.floor(windowBlocks))
  return head + 1 <= window ? 0 : head - window + 1
}

function u256Be(value) {
  const out = new Uint8Array(32)
  let n = BigInt(value)
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn)
    n >>= 8n
  }
  return out
}

/** `keccak256(abi.encodePacked("PERC.recipientTag.v1", chainId, pool, d, pk_d))`. */
export function recipientTagV1(chainId, pool, rawAddress) {
  const raw = typeof rawAddress === 'string' ? evm.hexToBytes(asHex(rawAddress)) : Uint8Array.from(rawAddress)
  check(raw.length === 43, 'privacy address must be 43 bytes for a recipient tag')
  const poolBytes = evm.hexToBytes(asHex(pool))
  check(poolBytes.length === 20, 'pool address must be 20 bytes')
  const packed = new Uint8Array(20 + 32 + 20 + 11 + 32)
  packed.set(TAG_DOMAIN, 0)
  packed.set(u256Be(chainId), 20)
  packed.set(poolBytes, 52)
  packed.set(raw, 72)
  return asHex(keccak_256(packed))
}

export function diversifierIndexHex(index) {
  check(Number.isSafeInteger(index) && index >= 0, 'Invalid diversifier index')
  const bytes = new Uint8Array(11)
  let n = index
  for (let i = 0; i < 11 && n > 0; i++) {
    bytes[i] = n & 0xff
    n = Math.floor(n / 256)
  }
  return evm.bytesToHex(bytes).slice(2)
}

function noteFieldHex(value) {
  if (value == null) return null
  if (typeof value === 'string') return asHex(value)
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return asHex(value)
  throw new Error('Indexer note field is neither hex nor bytes')
}

async function loadReceiveBook() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(walletDir, 'receive-book.json'), 'utf8'))
    const ints = value => (Array.isArray(value) ? value : [])
      .filter(n => Number.isSafeInteger(n) && n >= 2)
    return {
      otaIndices: [...new Set(ints(raw.otaIndices))].sort((a, b) => a - b),
      legacyIndices: [...new Set(ints(raw.legacyIndices))].sort((a, b) => a - b),
    }
  } catch (e) {
    if (e.code === 'ENOENT') return {otaIndices: [], legacyIndices: []}
    throw e
  }
}

function bookWatchIndices(book) {
  return [SHIELD_DIVERSIFIER_INDEX, RECEIVE_DIVERSIFIER_INDEX,
    ...new Set([...book.otaIndices, ...book.legacyIndices])]
}

async function loadInboxState(file) {
  try {
    const state = JSON.parse(await fs.readFile(file, 'utf8'))
    const cursor = state?.cursor
    check(Number.isSafeInteger(cursor?.afterBlock) && cursor.afterBlock >= 0 &&
      BYTES32.test(cursor.blockHash) && typeof cursor.queueLength === 'string' && /^\d+$/.test(cursor.queueLength) &&
      state.notes && typeof state.notes === 'object' && !Array.isArray(state.notes), 'Invalid account inbox checkpoint')
    return state
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}
// Rust expects JSON numbers for u64 and byte arrays. A proof must keep its exact
// integer representation across the durable intent file and the HTTP request.
export function wireJson(v) {
  if (typeof v === 'bigint') return v.toString()
  if (Array.isArray(v)) return '[' + v.map(wireJson).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k,x]) => JSON.stringify(k)+':'+wireJson(x)).join(',') + '}'
  return JSON.stringify(v)
}
export const amountText = (n, a) => evm.formatUnits(BigInt(n), a.noteDecimals)
const fn = s => evm.parseAbiItem('function ' + s)
const encode = (sig, args) => {
  const f = fn(sig)
  return evm.encodeFunctionData({abi: [f], functionName: f.name, args})
}
export function amountUnits(value, a) {
  check(typeof value === 'string' && /^(0|[1-9]\d*)(\.\d+)?$/.test(value) &&
    (value.split('.')[1]?.length || 0) <= a.noteDecimals, 'Amount must fit the private asset decimals exactly.')
  const n = evm.parseUnits(value, a.noteDecimals)
  check(n > 0n && n <= 0x7fffffffffffffffn, 'Amount outside the wallet proof range.')
  return n
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase()
export function accountKeys(wasm, seed, account, diversifierIndex = SHIELD_DIVERSIFIER_INDEX) {
  check(Number.isSafeInteger(account) && account >= 0 && account < 0x80000000, 'Invalid local privacy account index')
  check(Number.isSafeInteger(diversifierIndex) && diversifierIndex >= 0, 'Invalid diversifier index')
  const request = {seed_hex: seed.toString('hex'), account_id: account, bip44_coin_type: 60}
  if (diversifierIndex !== SHIELD_DIVERSIFIER_INDEX) request.diversifier_index_hex = diversifierIndexHex(diversifierIndex)
  const keys = plain(wasm.keys(request))
  const bytes = evm.hexToBytes(asHex(keys.raw_address_hex))
  return {...keys, account, diversifierIndex, address: bech32m.encode('perc', bech32m.toWords(bytes), 1023)}
}
function recipientBytes(value) {
  const {prefix, words} = bech32m.decode(value, 1023)
  const bytes = Uint8Array.from(bech32m.fromWords(words))
  check(prefix === 'perc' && bytes.length === 43, 'Expected a 43-byte perc1 privacy recipient')
  return evm.bytesToHex(bytes)
}
export async function rpc(method, params) {
  const response = await fetch(config.rpc, {method: 'POST', headers: {'Content-Type':'application/json','User-Agent':'Mozilla/5.0'},
    body: JSON.stringify({jsonrpc:'2.0', id:1, method, params}), signal:AbortSignal.timeout(18000)})
  check(response.ok, 'BSC RPC HTTP ' + response.status + ' for ' + method)
  const data = await response.json()
  check(!data.error && 'result' in data, 'BSC RPC rejected ' + method + ': ' + (data.error?.message || 'missing result'))
  return data.result
}
export async function call(target, sig, args = [], at = 'latest') {
  const f = fn(sig)
  const raw = await rpc('eth_call', [{to:target, data:encode(sig, args)}, at])
  return evm.decodeFunctionResult({abi:[f],functionName:f.name,data:raw})
}
export async function index(path, pool, params = {}, allowPending = false) {
  const url = new URL(config.indexer + '/' + path)
  url.search = new URLSearchParams({pool, ...params})
  const resp = await fetch(url, {signal:AbortSignal.timeout(20000)})
  if (allowPending && [404,409].includes(resp.status)) return null
  check(resp.ok, 'Indexer ' + path + ' returned HTTP ' + resp.status)
  return resp.json()
}
export async function assetState(symbol) {
  check(Object.hasOwn(config.assets, symbol), 'Choose one of: ' + Object.keys(config.assets).join(', '))
  const a = {...config.assets[symbol], symbol}
  const [chain, anchor, header] = await Promise.all([rpc('eth_chainId', []),
    rpc('eth_getBlockByNumber', [evm.toHex(config.checkpoint.number),false]), rpc('eth_getBlockByNumber',['finalized',false])])
  check(Number(BigInt(chain)) === 56 && anchor?.hash === config.checkpoint.hash && header, 'Wrong BSC network or finality')
  const at = header.number
  const [asset, scale, vk, poolCode, max] = await Promise.all([
    call(a.pool,'underlying() view returns (address)',[],at),call(a.pool,'scale() view returns (uint256)',[],at),
    call(a.pool,'verifierSetId() view returns (bytes32)',[],at),rpc('eth_getCode',[a.pool,at]),
    call(a.pool,'maxActions() view returns (uint256)',[],at)])
  check(same(asset,a.address || a.wrapped) && scale === 10n ** BigInt(a.publicDecimals - a.noteDecimals) &&
    evm.keccak256(poolCode) === config.poolCodehash && vk === config.verifierSetId && max >= 1n && max <= 40n, 'Pool identity changed')
  if (symbol === 'BNB') {
    const [bound, wrapper, code] = await Promise.all([call(a.gateway,'pool() view returns (address)',[],at),
      call(a.gateway,'weth() view returns (address)',[],at),rpc('eth_getCode',[a.gateway,at])])
    check(same(bound,a.pool) && same(wrapper,a.wrapped) && evm.keccak256(code) === config.gatewayCodehash, 'Native gateway changed')
  } else {
    check(evm.keccak256(await rpc('eth_getCode',[a.address,at])) === a.codehash, symbol + ' token code changed')
  }
  return {...a, scale, maxActions:Number(max), at}
}

export async function frozenPath(wasm, a, cmx) {
  const got = await index('merkle_path',a.pool,{cmx:asHex(cmx).slice(2)},true)
  if (!got) return null
  const root = got.anchor_root || got.root
  check(got.frozen === true && Number.isSafeInteger(got.position) && got.position >= 0 &&
    got.siblings?.length === 32 && /^0x[\da-f]{64}$/i.test(asHex(root)), 'Malformed frozen Merkle path')
  const rebuilt = plain(wasm.merkle_root_from_path({cmx_be_hex:asHex(cmx),position:got.position,siblings:got.siblings}))
  check(asHex(rebuilt.root_le_hex) === asHex(root), 'Merkle path does not open this note')
  if (!await call(a.pool,'isValidAnchor(bytes32) view returns (bool)',[reverse(root)],a.at)) return null
  return {cmx_hex:asHex(cmx).slice(2),position:got.position,siblings:got.siblings,anchor_hex:asHex(root)}
}

function decodeNoteAddedV2(log) {
  check(asHex(log.topics?.[0]) === NOTE_ADDED_V2_TOPIC && log.topics?.length >= 4, 'Not a NoteAddedV2 log')
  const [enc, , epk] = evm.decodeAbiParameters(
    [{type: 'bytes'}, {type: 'bytes'}, {type: 'bytes32'}, {type: 'bytes32'}],
    log.data,
  )
  return {
    block_number: Number(BigInt(log.blockNumber)),
    cmx: asHex(log.topics[1]),
    nf_old: asHex(log.topics[3]),
    enc_ciphertext: asHex(enc),
    epk: asHex(epk),
    token_id: undefined,
  }
}

function scanCandidate(row, cmx) {
  const enc = noteFieldHex(row.enc_ciphertext)
  const epk = noteFieldHex(row.epk)
  const nf = noteFieldHex(row.nf_old)
  check(BYTES32.test(epk) && BYTES32.test(nf), 'Incomplete encrypted note in pool history')
  // Coordinator settlements have a commitment only. Their openings live in trade journals.
  if (enc === '0x' && epk === evm.zeroHash && nf === evm.zeroHash) return null
  check(/^0x[\da-f]{1160}$/i.test(enc), 'Incomplete encrypted note in pool history')
  return {cmx_hex: cmx.slice(2), epk_hex: epk.slice(2), enc_ciphertext_hex: enc.slice(2), nf_old_hex: nf.slice(2),
    token_id: row.token_id}
}

function ingestCandidates(wasm, keys, notes, seen, rows) {
  const candidates = new Map()
  for (const row of rows) {
    const cmx = noteFieldHex(row.cmx)
    check(BYTES32.test(cmx), 'Invalid commitment in pool history')
    if (seen.has(cmx)) continue
    check(!Object.hasOwn(notes, cmx), 'Pool history repeated a commitment from the previous checkpoint')
    const candidate = scanCandidate(row, cmx)
    seen.add(cmx)
    if (candidate) candidates.set(cmx, candidate)
  }
  if (!candidates.size) return
  const {owned_notes} = plain(wasm.scan({bn254_ivk_hex: keys.bn254_ivk_hex, notes: [...candidates.values()]}))
  for (const note of owned_notes) {
    if (BigInt(note.value_sats) === 0n) continue
    const cmx = asHex(note.cmx_hex)
    const tokenId = candidates.get(cmx).token_id
    notes[cmx] = {note, tokenId: tokenId == null ? null : String(tokenId)}
  }
}

async function fetchIndexerTagNotes(pool, tag, fromBlock, toBlock) {
  const kept = []
  let offset = 0
  while (true) {
    const page = await index('notes', pool, {
      tag, from_block: String(fromBlock), limit: String(NOTES_PAGE), offset: String(offset),
    })
    check(Array.isArray(page), 'Invalid tag inbox page from indexer')
    for (const row of page) {
      const block = Number(row.block_number)
      check(Number.isSafeInteger(block) && block >= 0, 'Invalid note block in tag inbox')
      if (block < fromBlock) continue
      if (block > toBlock) return kept
      kept.push(row)
    }
    if (page.length < NOTES_PAGE) return kept
    offset += page.length
  }
}

async function fetchRpcTagNotes(pool, tag, fromBlock, toBlock) {
  const kept = []
  for (let start = fromBlock; start <= toBlock; start += RPC_LOG_CHUNK) {
    const end = Math.min(toBlock, start + RPC_LOG_CHUNK - 1)
    const logs = await rpc('eth_getLogs', [{
      address: pool,
      topics: [NOTE_ADDED_V2_TOPIC, null, tag],
      fromBlock: evm.toHex(start),
      toBlock: evm.toHex(end),
    }])
    check(Array.isArray(logs), 'Invalid eth_getLogs tag inbox page')
    for (const log of logs) {
      const row = decodeNoteAddedV2(log)
      check(!log.removed && same(log.address, pool) && asHex(log.topics[2]) === tag &&
        Number.isSafeInteger(row.block_number) && row.block_number >= start && row.block_number <= end,
        'Unexpected log in tag inbox')
      kept.push(row)
    }
  }
  return kept
}

async function scanWatchedTags(wasm, keys, seed, pool, from, head, ingest) {
  const book = await loadReceiveBook()
  const floor = rpcFloor(head)
  const tags = new Set()
  for (const index of bookWatchIndices(book)) {
    const raw = asHex(accountKeys(wasm, seed, keys.account, index).raw_address_hex)
    tags.add(recipientTagV1(56, pool, raw))
  }
  for (const tag of tags) {
    if (from < floor) ingest(await fetchIndexerTagNotes(pool, tag, from, floor - 1))
    ingest(await fetchRpcTagNotes(pool, tag, Math.max(from, floor), head))
  }
}

// /txs is newest first, with an exclusive cursor and complete boundary blocks.
// It includes pre-tag, zero-tag and unlisted recipients, plus journal-only settlements.
async function scanArchive(pool, from, head, ingest) {
  let before = head + 1
  while (before > from) {
    const page = await index('txs', pool, {before_block: String(before), limit: '25'})
    check(Array.isArray(page.items), 'Invalid pool history page')
    let oldest = before
    const rows = []
    for (const tx of page.items) {
      const block = tx.block_number
      check(Number.isSafeInteger(block) && block >= 0 && block < before && Array.isArray(tx.notes),
        'Invalid pool history block')
      oldest = Math.min(oldest, block)
      if (block < from) continue
      for (const row of tx.notes) {
        check(typeof row.pool === 'string' && same(row.pool, pool), 'Unexpected pool in note history')
        rows.push(row)
      }
    }
    ingest(rows)
    if (page.next_before_block === null) return
    check(oldest < before && page.next_before_block === oldest, 'Incomplete pool history cursor')
    before = oldest
  }
}

async function canonicalBlockHash(height) {
  const header = await rpc('eth_getBlockByNumber', [evm.toHex(height), false])
  check(BYTES32.test(header?.hash) && header.number != null && BigInt(header.number) === BigInt(height),
    'Missing canonical header for balance block ' + height)
  return asHex(header.hash)
}

async function accountInbox(wasm, keys, a, head, seed, headHash) {
  check(seed instanceof Uint8Array, 'Seed required for account inbox sync')
  check(Number.isSafeInteger(keys.account) && keys.account >= 0, 'Missing privacy account on key material')
  const ownerTag = recipientTagV1(56, a.pool, keys.raw_address_hex)
  // Older per-tag files cannot attest to untagged history. Keep them intact and
  // bootstrap a verified checkpoint scoped to this wallet, chain and full pool.
  const file = path.join(walletDir, `tag-inbox-v2-a${keys.account}-${ownerTag.slice(2)}.json`)
  let state = await loadInboxState(file)
  const previous = state?.cursor
  // A request pinned to an older block (including an Indexer temporarily behind)
  // gets its own view without replacing a later durable checkpoint.
  const historical = previous && previous.afterBlock > head
  if (historical) {
    state = null
  } else if (previous) {
    const canonical = previous.afterBlock === head ? headHash : await canonicalBlockHash(previous.afterBlock)
    if (canonical !== previous.blockHash) state = null
  }
  state ??= {cursor: null, notes: {}}
  const from = state.cursor ? state.cursor.afterBlock + 1 : 0
  let dirty = from <= head
  if (dirty) {
    const count = await call(a.pool, 'cmxQueueLength() view returns (uint256)', [], a.at)
    const added = count - BigInt(state.cursor?.queueLength ?? 0)
    check(added >= 0n, 'Pool note queue shrank on the same chain. Retry the balance query.')
    if (added > 0n) {
      const seen = new Set()
      const ingest = rows => ingestCandidates(wasm, keys, state.notes, seen, rows)
      if (state.cursor) await scanWatchedTags(wasm, keys, seed, a.pool, from, head, ingest)
      if (BigInt(seen.size) < added) await scanArchive(a.pool, from, head, ingest)
      check(BigInt(seen.size) === added, 'Incomplete pool note history at block ' + head + '. Retry the balance query.')
    }
    state.cursor = {afterBlock: head, blockHash: headHash, queueLength: String(count)}
  }
  const discovered = new Map()
  for (const [cmx, row] of Object.entries(state.notes)) {
    if (a.tokenId != null && row.tokenId == null) {
      const detail = await index('note', a.pool, {cmx})
      check(asHex(detail.cmx) === cmx && detail.token_id != null, 'Asset identity missing for an owned note')
      row.tokenId = String(detail.token_id)
      dirty = true
    }
    if (a.tokenId == null || sameAsset(row.tokenId, a.tokenId)) discovered.set(cmx, row.note)
  }
  return {discovered, file: historical ? null : file, state, dirty}
}

export async function scan(wasm, keys, asset, seed) {
  const status = await index('status',asset.pool)
  check(status?.canonical === true && status.frozen_paths_ready === true && typeof status.pool_address === 'string' && same(status.pool_address,asset.pool) &&
    Number.isSafeInteger(status.last_finalized_block) && status.last_finalized_block >= 0, 'Indexer is still synchronizing')
  const indexedThrough = Math.min(Number(BigInt(asset.at)),status.last_finalized_block)
  const a = {...asset,at:evm.toHex(indexedThrough)}
  const headHash = await canonicalBlockHash(indexedThrough)
  if (indexedThrough === status.last_finalized_block) {
    check(typeof status.last_finalized_block_hash === 'string' &&
      asHex(status.last_finalized_block_hash) === headHash,'Indexer and BSC disagree on the balance snapshot')
  }
  const {discovered, file, state, dirty} = await accountInbox(wasm,keys,a,indexedThrough,seed,headHash)
  for (const trade of await localJournals('trade')) {
    for (const item of trade.notes || []) {
      if (!same(item.pool,a.pool) || (a.tokenId == null ? item.tokenId != null : !sameAsset(item.tokenId,a.tokenId))) continue
      const cmx = asHex(item.note.cmx_hex)
      const saved = trade.outputOpening ?? (item.tokenId == null ? trade.cashOpening : trade.sharesOpening)
      if (saved?.opening) {
        const {owned_note} = plain(wasm.predict_recover_note({ivk_le_hex:keys.bn254_ivk_hex,opening:saved.opening,
          d_hex:saved.d_hex,cmx_be_hex:cmx,value_units:String(item.note.value_sats),
          ...(a.tokenId != null ? {token_id:tokenField(a.tokenId)} : {})}))
        if (owned_note) discovered.set(cmx,owned_note)
        else check(trade.privacyAddress !== keys.address,'Cannot authenticate the saved settlement note for this account')
      } else if (trade.privacyAddress === keys.address) {
        // Older journals can contain only the already recovered, account-scoped note.
        discovered.set(cmx,{...item.note,value_sats:safeAmount(BigInt(item.note.value_sats))})
      }
    }
  }
  const owned = [...discovered.values()]
  const query={nk_hex:keys.nk_hex,notes:owned}
  const {nullifiers}=plain(a.tokenId ? wasm.compute_token_nullifiers_wasm({...query,token_id:tokenField(a.tokenId)}) : wasm.compute_nullifiers_wasm(query))
  check(nullifiers.length === owned.length, 'Invalid wallet nullifier count')
  const notes = []
  for (const [i,note] of owned.entries()) {
    const nf = reverse(nullifiers[i])
    const [spent,exists] = await Promise.all([call(a.pool,'isSpent(bytes32) view returns (bool)',[nf],a.at),
      call(a.pool,'cmxExists(bytes32) view returns (bool)',[asHex(note.cmx_hex)],a.at)])
    if (!exists) continue
    const path = spent ? null : await frozenPath(wasm,a,note.cmx_hex)
    notes.push({note,nf,path,state:spent ? 'spent' : path ? 'spendable' : 'pending'})
  }
  if (dirty) {
    check(await canonicalBlockHash(indexedThrough) === headHash, 'Balance snapshot changed during sync. Retry the balance query.')
    if (file) await save(file, state)
  }
  return {notes,indexedThrough}
}

export function accountBalance(notes, reserved, asset) {
  const units = {spendable:0n,pending:0n,reserved:0n}
  const rows = notes.map(row => {
    const state = row.state === 'spendable' && reserved.has(row.nf) ? 'reserved' : row.state
    if (state !== 'spent') units[state] += BigInt(row.note.value_sats)
    return {...row,state}
  })
  const amounts = {total:amountText(units.spendable + units.pending + units.reserved,asset)}
  for (const [state,value] of Object.entries(units)) amounts[state] = amountText(value,asset)
  return {rows,amounts}
}

export async function prove(kind, witness) {
  const files = config.circuits[kind]
  const [wasm, zkey] = await Promise.all([artifact(files[kind + '_js/' + kind + '.wasm'],'.wasm'),
    artifact(files[kind + '_final.zkey'],'.zkey')])
  const {proof, publicSignals} = await groth16.fullProve(plain(witness),wasm,zkey,undefined,undefined,{singleThread:true})
  const [a,b,c] = [proof.pi_a,proof.pi_b,proof.pi_c]
  return {hex:'0x' + [a[0],a[1],b[0][1],b[0][0],b[1][1],b[1][0],c[0],c[1]].map(x=>BigInt(x).toString(16).padStart(64,'0')).join(''),
    signals:publicSignals}
}
export function selectNotes(rows, n) {
  const sorted = rows.filter(x=>x.state === 'spendable').sort((a,b) => {
    const x = BigInt(a.note.value_sats), y = BigInt(b.note.value_sats)
    return x === y ? 0 : x > y ? -1 : 1
  })
  const picked = []
  let total = 0n
  for (const row of sorted) {
    picked.push(row); total += BigInt(row.note.value_sats)
    if (total >= n) return picked
  }
  throw new Error('Insufficient confirmed spendable privacy balance.')
}

export async function selectLiveNotes(rows, n, pool) {
  const picked = selectNotes(rows,n)
  const spent = await Promise.all(picked.map(({nf}) => call(pool,'isSpent(bytes32) view returns (bool)',[nf],'latest')))
  check(!spent.some(Boolean), 'A selected note was spent after the indexed balance. Wait for the Indexer and retry.')
  return picked
}
export const transferSig = 'transfer((bytes actions,uint256[8] bindingProof) call)'
export const publicCall = bundle => evm.decodeFunctionData({abi:[fn(transferSig)],data:encodeTransferCalldata(bundle)}).args[0]

export async function proveSpend(wasm, req, tokenField) {
  const kind = tokenField ? 'action_1155' : 'action'
  const built = plain(tokenField ? wasm.predict_shares_spend_prepare({token_id:tokenField,spend:req}) : wasm.prove_note_prepare(req))
  const actions = []
  for (const witness of built.witness_inputs) actions.push((await prove(kind,witness)).hex)
  const binding = await prove('binding',built.binding_witness_input)
  return {prepared:built,final:plain(wasm.prove_note_finalize({prepared:built.prepared,proof_hexes:actions,binding_proof_hex:binding.hex}))}
}

export async function reservations(pool, except) {
  const result = new Set()
  for (const p of await localJournals('intent')) {
    if (same(p.pool,pool) && !['cancelled','finalized','refused','reverted'].includes(p.stage))
      for (const nf of p.spentNullifiers) result.add(nf)
  }
  for (const t of await localJournals('trade')) {
    if (t.id===except || ['settled','cancelled','refunded'].includes(t.stage)) continue
    for (const r of t.reservations || []) if (same(r.pool,pool)) result.add(r.nf)
    // Previous wallets recorded base-pool nullifiers for token-bound notes. Preserve the
    // actual nullifiers from their already-prepared transactions until the trade is resolved.
    for (const step of Object.values(t.steps || {})) {
      if (step.path!=='/ecosystem/submit' || !step.body)continue
      const body=JSON.parse(step.body)
      const source=body.operation==='predict-shares-unshield' ? (t.terms?.sharesPool || config.ecosystem.sharesPool) :
        body.operation==='pancake-swap' && t.terms?.inputMulti ? t.terms.inputPool : null
      if(source && same(source,pool))for(const action of body.bundle.actions)result.add(asHex(action.nullifier))
    }
  }
  return result
}

export async function prepare(wasm, seed, account, args, a, reserved) {
  const from = evm.getAddress(args.from), n = amountUnits(args.amount,a), operation = args.operation
  const [root, frozenRoot, leaves] = await Promise.all([call(a.pool,'confirmedRoot() view returns (bytes32)',[],a.at),
    call(a.pool,'cmxFrozenRoot() view returns (uint256)',[],a.at),index('frozen_leaves',a.pool)])
  check(Array.isArray(leaves.leaves), 'Frozen-leaf set unavailable')
  const base = {seed_hex:seed.toString('hex'),account_id:account,bip44_coin_type:60,chain_id:56,pool_address:a.pool,
    anchor_hex:reverse(root),expected_frozen_root:evm.toHex(frozenRoot,{size:32}),frozen_blacklist:leaves.leaves}
  const keys = accountKeys(wasm,seed,account)
  const tx = (to,data,value=0n) => ({from,to,data,value:value.toString(),chainId:56})
  const out = {id:args.id, operation, asset:a.symbol, account, pool:a.pool, amount:amountText(n,a), grossUnits:n.toString(),
    from,recipient:args.to || keys.address,stage:'prepared',transactions:[],spentNullifiers:[],outputs:[]}
  if (operation === 'shield') {
    check(!args.to && !args.sponsored, 'Shield credits the selected local privacy account')
    const fee = await call(a.pool,'shieldFeeOf(uint256) view returns (uint256)',[n],a.at)
    check(n > fee, 'Shield amount does not cover the pool fee')
    const prepared = plain(wasm.shield_prepare({...base,amount_sats:safeAmount(n-fee)}))
    const action = await prove('action',prepared.witness_input), binding = await prove('binding',prepared.binding_witness_input)
    const final = plain(wasm.shield_finalize({prepared:prepared.prepared,proof_hex:action.hex,binding_proof_hex:binding.hex}))
    if (a.gateway) {
      out.transactions.push(tx(a.gateway,encodeNativeEthShieldCalldata(n,final.bundle),n*a.scale))
    } else {
      const allowance = await call(a.address,'allowance(address,address) view returns (uint256)',[from,a.pool])
      if (allowance < n*a.scale) out.transactions.push(tx(a.address,encode('approve(address spender,uint256 amount)',[a.pool,n*a.scale])))
      out.transactions.push(tx(a.pool,encodeWrappedShieldCalldata(n,final.bundle)))
    }
    out.feeUnits=fee.toString(); out.netUnits=(n-fee).toString(); out.outputs=[asHex(final.cmx_hex)]
    return out
  }
  check(operation === 'transfer' || operation === 'unshield', 'Unknown privacy operation')
  const {notes} = await scan(wasm,keys,a,seed)
  const picked = await selectLiveNotes(notes.filter(row=>!reserved.has(row.nf)),n,a.pool)
  const req = {...base,max_actions:a.maxActions,spend_notes:picked.map(x=>({...x.note,value_sats:safeAmount(BigInt(x.note.value_sats))})),
    merkle_path_overrides:picked.map(x=>x.path)}
  let fee = 0n, treasuryCommit
  if (operation === 'transfer') {
    req.transfer_output = {value_sats:safeAmount(n),recipient_raw_address_hex:recipientBytes(args.to)}
    if (args.sponsored) {
      const gateway = config.feeGateway
      const [bps, treasury, commit, code] = await Promise.all([call(gateway,'transferFeeBps(address) view returns (uint16)',[a.pool],a.at),
        call(gateway,'treasuryAddressRaw() view returns (bytes)',[],a.at),call(gateway,'treasuryAddrCommit() view returns (uint256)',[],a.at),
        rpc('eth_getCode',[gateway,a.at])])
      check(evm.keccak256(code) === config.feeGatewayCodehash && Number(bps) > 0, 'This asset uses a wallet-paid transfer')
      fee = (n * BigInt(bps) + 9999n) / 10000n
      check(n > fee, 'Transfer fee consumes the amount')
      req.executor_hex = gateway
      req.protocol_fee = {fee_bps:Number(bps),treasury_raw_address_hex:treasury}
      treasuryCommit = commit
    }
  } else {
    const recipient = evm.getAddress(args.to)
    check(recipient !== evm.zeroAddress, 'Invalid withdrawal recipient')
    check(!a.gateway || !same(recipient,a.gateway), 'Cannot withdraw native BNB to the gateway')
    const payee = args.swap ? args.swap.coordinator : a.gateway || recipient
    const collector = await call(a.pool,'feeCollector() view returns (address)',[],a.at)
    fee = same(collector,payee) ? 0n : await call(a.pool,
      a.multi ? 'unshieldFeeOf(address,uint256) view returns (uint256)' : 'unshieldFeeOf(uint256) view returns (uint256)',
      a.multi ? [a.token, n] : [n], a.at)
    check(n > fee, 'Withdrawal amount does not cover the fee')
    const context = args.swap?.context || (a.gateway ? await call(a.gateway,'unshieldContext(uint256,address) view returns (bytes32)',[n,recipient],a.at) : evm.zeroHash)
    req.recipient_meta_hex = evm.keccak256(evm.encodeAbiParameters(evm.parseAbiParameters('address,uint256,bytes32'),[payee,fee,context]))
    req.unshield_amount_sats = safeAmount(n)
    if (args.swap || a.gateway) req.executor_hex = args.swap?.coordinator || a.gateway
  }
  const {prepared,final} = await proveSpend(wasm, req, a.multi ? tokenField(a.tokenId) : undefined)
  const callData = publicCall(final.bundle)
  out.spentNullifiers=picked.map(x=>x.nf)
  out.outputs=final.bundle.actions.map(x=>asHex(x.cmx))
  out.feeUnits=fee.toString(); out.netUnits=(n-fee).toString()
  if (args.swap) return {...out, bundle:final.bundle, privacyCall:callData}
  if (operation === 'transfer' && args.sponsored) {
    const t = prepared.transfer_fee
    check(t && BigInt(t.treasury_commit_hex) === treasuryCommit && BigInt(t.fee_sats) === fee && BigInt(t.paid_sats) === n-fee,
      'Wallet fee witness differs from the on-chain treasury or fee')
    const feeProof = await prove('transfer_fee',t.witness_input)
    check(BigInt(feeProof.signals[0]) === BigInt(t.pub_hash_hex), 'Fee proof public inputs differ')
    out.relay = {path:'/transfer/submit',json:wireJson({contract:a.pool,bundle:final.bundle,transfer_fee_proof:feeProof.hex})}
    const proofWords = Array.from({length:8},(_,i)=>BigInt('0x' + feeProof.hex.slice(2+64*i,66+64*i)))
    out.expectedRelayTx = {to:config.feeGateway,data:encode('transferWithProportionalFee(address,(bytes actions,uint256[8] bindingProof),uint256[8])',
      [a.pool,callData,proofWords]),value:'0'}
  } else if (operation === 'transfer') {
    out.transactions.push(tx(a.pool,encodeTransferCalldata(final.bundle)))
  } else {
    const data = a.gateway ? encode('unshieldETH(uint256,address,(bytes actions,uint256[8] bindingProof))',[n,args.to,callData])
      : encode('unshield(uint256,address,bytes32,address,(bytes actions,uint256[8] bindingProof))',[n,args.to,evm.zeroHash,evm.zeroAddress,callData])
    if (args.sponsored) {
      out.relay = {path:a.gateway ? '/wrapped/native-eth/unshield/submit' : '/wrapped/unshield/submit',
        json:wireJson({contract:a.pool,bundle:final.bundle,amount_units:n,recipient_evm:args.to,...(a.gateway?{native_gateway:a.gateway}:{})})}
      out.expectedRelayTx = {to:a.gateway || a.pool,data,value:'0'}
    } else out.transactions.push(tx(a.gateway || a.pool,data))
  }
  return out
}
