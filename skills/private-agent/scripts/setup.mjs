import {execFile, spawnSync} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {ensureDirectory, fileStat, missingVaultState, ownerOnly, predictFile, unlockFile, vaultFile, walletDir} from './client-files.mjs'

const root = new URL('../', import.meta.url)
const require = createRequire(import.meta.url)

async function credentialState(file) {
  const st = await fileStat(file)
  if (!st) return 'missing'
  if (!st.isFile() || !ownerOnly(st)) return 'unsafe-permissions-or-type'
  return st.size ? 'present' : 'empty'
}

// This entry point must also run immediately after extraction, before npm ci.
export async function doctor() {
  const pkg = JSON.parse(await fs.readFile(new URL('package.json', root)))
  const config = JSON.parse(await fs.readFile(new URL('bsc.json', root)))
  const missing = Object.keys(pkg.dependencies).filter(name => {
    try { require.resolve(name); return false } catch { return true }
  })
  const runtime = {}
  for (const spec of [config.walletModule, config.walletWasm]) {
    try {
      const data = await fs.readFile(new URL('runtime/' + spec.file, root))
      runtime[spec.file] = createHash('sha256').update(data).digest('hex') === spec.sha256 ? 'verified' : 'checksum-mismatch'
    } catch (e) { if (e.code !== 'ENOENT') throw e; runtime[spec.file] = 'missing' }
  }
  const baw = spawnSync('baw', ['--version'], {encoding:'utf8', timeout:5000})
  const dir = await fileStat(walletDir)
  const usable = dir?.isDirectory() && ownerOnly(dir)
  const vault = usable ? await fileStat(vaultFile) : null
  let vaultState = 'missing'
  if (dir && !usable) vaultState = 'unsafe-directory'
  else if (vault) vaultState = vault.isFile() ? 'present' : 'unsafe-file'
  else if (usable) vaultState = await missingVaultState()
  const unlock = await credentialState(unlockFile())
  const keyFromEnv = Boolean(process.env.PREDICT_API_KEY?.trim())
  const keySource = keyFromEnv ? 'environment' : process.env.PREDICT_API_KEY_FILE ? 'configured-file' : 'local-file'
  return {
    skillVersion:pkg.version, skillDirectory:fileURLToPath(root), node:process.versions.node,
    nodeSupported:Number(process.versions.node.split('.')[0]) >= 22, missingDependencies:missing, runtime,
    baw:baw.status === 0 ? 'ready' : baw.error?.code === 'ENOENT' ? 'missing' : 'failed-to-start',
    bawVersion:baw.status === 0 ? baw.stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null : null,
    wallet:{directory:walletDir, vault:vaultState,
      unlockFile:unlockFile(), unlock, source:process.env.PERC20_PASSWORD_FILE ? 'configured-path' : 'default-path'},
    predict:{source:keySource, credential:keyFromEnv ? 'present' : await credentialState(predictFile())}
  }
}

async function askForPredictKey() {
  if (process.platform !== 'darwin') throw new Error('Enter the key in the local OpenClaw Skill API Key field.')
  const prompt = 'text returned of (display dialog "Save the Predict API key on this Mac for PERC20. This replaces any previously saved local key." with title "PERC20 · Predict" default answer "" with hidden answer buttons {"Cancel", "Save"} default button "Save" cancel button "Cancel")'
  try { return (await promisify(execFile)('/usr/bin/osascript', ['-e', prompt], {timeout:120000})).stdout }
  catch { throw new Error('Local credential dialog cancelled or unavailable. The key was not saved.') }
}

export async function configurePredictKey(prompt = askForPredictKey) {
  if (process.env.PREDICT_API_KEY?.trim() || process.env.PREDICT_API_KEY_FILE)
    throw new Error('An explicit Predict credential is configured. Edit that setting on this host.')
  const file = predictFile()
  const old = await fileStat(file)
  if (old && (!old.isFile() || !ownerOnly(old))) throw new Error('Check permissions on the existing local Predict key file.')
  const key = (await prompt()).trim()
  if (!key || /\s/.test(key) || key.length > 4096) throw new Error('Enter one Predict API key in the private input field.')
  await ensureDirectory(path.dirname(file))
  const tmp = file + '.' + randomUUID() + '.tmp'
  const handle = await fs.open(tmp, 'wx', 0o600)
  try {
    try { await handle.writeFile(key + '\n'); await handle.sync() } finally { await handle.close() }
    await fs.rename(tmp, file)
  } finally { await fs.rm(tmp, {force:true}) }
  return {predictCredential:'saved-on-this-mac'}
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const cmd = process.argv[2] || 'doctor'
    if (process.argv.length > 3 || !['doctor','predict-key'].includes(cmd)) throw new Error('Use doctor or predict-key without arguments.')
    console.log(JSON.stringify(cmd === 'doctor' ? await doctor() : await configurePredictKey(), null, 2))
  } catch (e) { console.error(e.message); process.exitCode = 1 }
}
