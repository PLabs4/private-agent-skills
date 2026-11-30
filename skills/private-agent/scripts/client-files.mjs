import {constants} from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const walletDir = path.resolve(process.env.PERC20_WALLET_DIR || path.join(os.homedir(), '.perc20', 'openclaw'))
export const vaultFile = path.join(walletDir, 'vault.json')
export const unlockFile = () => process.env.PERC20_PASSWORD_FILE || walletDir + '.unlock'
export const predictFile = () => process.env.PREDICT_API_KEY_FILE || path.join(os.homedir(), '.perc20', 'credentials', 'predict-api-key')

export async function fileStat(file) {
  try { return await fs.lstat(file) }
  catch (e) { if (e.code === 'ENOENT') return null; throw e }
}

export function ownerOnly(st) {
  return st.uid === process.getuid() && (st.mode & 0o077) === 0
}

export async function missingVaultState() {
  const names = await fs.readdir(walletDir)
  if (names.some(name => /^(intent-|trade-|tag-inbox-|receive-book\.json|vault\.json\.)/.test(name))) return 'missing-with-records'
  return names.some(name => name !== '.DS_Store') ? 'nonempty-directory' : 'missing'
}

export async function ensureDirectory(dir) {
  await fs.mkdir(dir, {recursive: true, mode: 0o700})
  const st = await fs.lstat(dir)
  if (!st.isDirectory() || !ownerOnly(st)) throw new Error('Use a user-owned private directory with mode 0700: ' + dir)
}

export async function readPrivateText(file, label) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await handle.stat()
    if (!st.isFile() || !ownerOnly(st)) throw new Error(label + ' must be a user-owned private regular file (0600).')
    return (await handle.readFile('utf8')).trimEnd()
  } finally { await handle.close() }
}

export async function predictApiKey() {
  const env = process.env.PREDICT_API_KEY?.trim()
  if (env) return env
  try {
    const key = await readPrivateText(predictFile(), 'Predict API key file')
    if (key && !/\s/.test(key)) return key
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  throw new Error('Predict needs PREDICT_API_KEY. Open Dashboard → Skills → private-agent → API Key, or use the local Mac predict-key dialog. Enter the key there, outside chat.')
}
