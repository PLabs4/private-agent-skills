import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import lockfile from 'proper-lockfile'
import {ensureDirectory, fileStat, missingVaultState, ownerOnly, readPrivateText, unlockFile, vaultFile, walletDir} from './client-files.mjs'
export {ensureDirectory, walletDir} from './client-files.mjs'

export const config = JSON.parse(await fs.readFile(new URL('../bsc.json', import.meta.url), 'utf8'))
export const cache = path.resolve(process.env.PERC20_CACHE_DIR || path.join(os.homedir(), '.cache', 'private-agent'))
export function check(ok, message) { if (!ok) throw new Error(message) }
export const json = obj => JSON.stringify(obj, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)
export function plain(v) {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]))
  if (ArrayBuffer.isView(v)) return Array.from(v)
  if (Array.isArray(v)) return v.map(plain)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
  return v
}

export async function save(file, value) {
  const tmp = file + '.' + randomBytes(12).toString('hex') + '.tmp'
  const handle = await fs.open(tmp, 'wx', 0o600)
  try { await handle.writeFile(json(value) + '\n'); await handle.sync() } finally { await handle.close() }
  await fs.rename(tmp, file)
  const directory = await fs.open(path.dirname(file), 'r')
  try { await directory.sync() } finally { await directory.close() }
}

async function passphrase(newVault) {
  const filename = unlockFile()
  if (newVault && !process.env.PERC20_PASSWORD_FILE) {
    // A leftover credential can belong to a wallet whose backup has yet to be restored.
    check(!await fileStat(filename), 'An unlock file already exists without its vault. Restore the matching wallet directory before continuing.')
    const handle = await fs.open(filename, 'wx', 0o600)
    try { await handle.writeFile(randomBytes(32).toString('hex') + '\n'); await handle.sync() }
    finally { await handle.close() }
    const parent = await fs.open(path.dirname(filename), 'r')
    try { await parent.sync() } finally { await parent.close() }
  }
  let key
  try { key = await readPrivateText(filename, 'Local unlock file') }
  catch (e) {
    if (e.code !== 'ENOENT') throw e
    throw new Error('The original unlock file is missing on this execution host. Set PERC20_PASSWORD_FILE to its existing path in the local private-agent settings.')
  }
  check(key.length >= 16, 'The local unlock file must contain at least 16 characters.')
  return key
}

const aad = Buffer.from('PERC20 skill privacy vault v1')
const kdf = (pass, salt) => scryptSync(pass, salt, 32, {N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024})

export async function withVault(create, run) {
  if (create) await ensureDirectory(walletDir)
  else {
    const dir = await fileStat(walletDir)
    check(dir, 'No privacy wallet at the selected location. Select the existing wallet directory or explicitly request a new wallet.')
    check(dir.isDirectory() && ownerOnly(dir), 'Use a user-owned private wallet directory (0700).')
  }
  const unlock = await lockfile.lock(walletDir, {realpath: true, stale: 600000, retries: 0})
  let seed
  try {
    const vault = await fileStat(vaultFile)
    if (!vault) {
      check(create, 'No vault.json in the selected wallet directory. Restore the original wallet or explicitly request a new wallet.')
      const state = await missingVaultState()
      check(state !== 'missing-with-records', 'Wallet records exist without vault.json. Restore the original vault before continuing.')
      check(state === 'missing' || process.env.PERC20_PASSWORD_FILE, 'The wallet directory already contains files. Check its original wallet or choose an empty directory for a new wallet.')
      const pass = await passphrase(true)
      seed = randomBytes(32)
      const salt = randomBytes(32), iv = randomBytes(12), key = kdf(pass, salt)
      const encryptor = createCipheriv('aes-256-gcm', key, iv)
      encryptor.setAAD(aad)
      const encrypted = Buffer.concat([encryptor.update(seed), encryptor.final()])
      await save(vaultFile, {version: 1, salt: salt.toString('hex'), iv: iv.toString('hex'),
        tag: encryptor.getAuthTag().toString('hex'), encrypted: encrypted.toString('hex')})
      key.fill(0)
    } else {
      check(vault.isFile(), 'Expected a regular vault.json in the wallet directory.')
      const handle = await fs.open(vaultFile, constants.O_RDONLY | constants.O_NOFOLLOW)
      let stored
      try { stored = JSON.parse(await handle.readFile('utf8')) } finally { await handle.close() }
      check(stored?.version === 1, 'Unknown vault version')
      const pass = await passphrase(false)
      const key = kdf(pass, Buffer.from(stored.salt, 'hex'))
      const dec = createDecipheriv('aes-256-gcm', key, Buffer.from(stored.iv, 'hex'))
      dec.setAAD(aad)
      dec.setAuthTag(Buffer.from(stored.tag, 'hex'))
      try { seed = Buffer.concat([dec.update(Buffer.from(stored.encrypted, 'hex')), dec.final()]) }
      catch { throw new Error('This unlock file cannot unlock the vault. Check the original wallet and its matching unlock file.') }
      finally { key.fill(0) }
    }
    return await run(seed)
  } finally { seed?.fill(0); await unlock() }
}

async function digest(filename) {
  const hash = createHash('sha256')
  const handle = await fs.open(filename, 'r')
  try { for await (const chunk of handle.createReadStream({autoClose: false})) hash.update(chunk) }
  finally { await handle.close() }
  return hash.digest('hex')
}

export async function artifact(spec, extension) {
  if(spec.file){
    check(['wallet.mjs','wallet_bg.wasm'].includes(spec.file),'Unknown packaged wallet file')
    const file=fileURLToPath(new URL('../runtime/'+spec.file,import.meta.url))
    check(await digest(file)===spec.sha256,'Packaged wallet checksum mismatch')
    return file
  }
  await ensureDirectory(cache)
  const file = path.join(cache, spec.sha256 + extension)
  try {
    check(await digest(file) === spec.sha256, 'Cached proof artifact hash mismatch')
    return file
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  const tmp = file + '.' + randomBytes(12).toString('hex') + '.partial'
  try {
    const resp = await fetch(spec.url, {redirect: 'error', signal: AbortSignal.timeout(240000)})
    check(resp.ok && resp.body, 'Artifact download failed: HTTP ' + resp.status + ' at ' + new URL(spec.url).pathname)
    const handle = await fs.open(tmp, 'wx', 0o600)
    try { await pipeline(Readable.fromWeb(resp.body), handle.createWriteStream()) } finally { await handle.close() }
    check(await digest(tmp) === spec.sha256, 'Downloaded proof artifact hash mismatch')
    await fs.rename(tmp, file)
    return file
  } finally { await fs.rm(tmp, {force: true}) }
}

export async function wasmWallet() {
  const [module, wasm] = await Promise.all([artifact(config.walletModule, '.mjs'), artifact(config.walletWasm, '.wasm')])
  const lib = await import(pathToFileURL(module))
  lib.initSync({module: await fs.readFile(wasm)})
  return lib
}

export function intentPath(id) {
  check(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id || ''), 'Use a unique --id of 1–64 letters, digits, underscores or hyphens.')
  return path.join(walletDir, 'intent-' + id + '.json')
}

export function tradePath(id) {
  return path.join(walletDir, 'trade-' + path.basename(intentPath(id)).slice('intent-'.length))
}
export async function localJournals(prefix) {
  const names = (await fs.readdir(walletDir)).filter(n => n.startsWith(prefix + '-') && n.endsWith('.json'))
  return Promise.all(names.map(async n => JSON.parse(await fs.readFile(path.join(walletDir,n),'utf8'))))
}
