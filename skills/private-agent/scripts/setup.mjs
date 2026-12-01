import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {fileStat, missingVaultState, ownerOnly, predictApiKey, unlockFile, vaultFile, walletDir} from './client-files.mjs'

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
  const projectKeyState = await predictApiKey().then(() => 'present', () => 'missing-or-invalid')
  return {
    skillVersion:pkg.version, skillDirectory:fileURLToPath(root), node:process.versions.node,
    nodeSupported:Number(process.versions.node.split('.')[0]) >= 22, missingDependencies:missing, runtime,
    baw:baw.status === 0 ? 'ready' : baw.error?.code === 'ENOENT' ? 'missing' : 'failed-to-start',
    bawVersion:baw.status === 0 ? baw.stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null : null,
    wallet:{directory:walletDir, vault:vaultState,
      unlockFile:unlockFile(), unlock, source:process.env.PERC20_PASSWORD_FILE ? 'configured-path' : 'default-path'},
    predict:{source:'project-guide', credential:projectKeyState}
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const cmd = process.argv[2] || 'doctor'
    if (process.argv.length > 3 || cmd !== 'doctor') throw new Error('Use doctor without arguments. The skill includes the PLabs project key for Predict.')
    console.log(JSON.stringify(await doctor(), null, 2))
  } catch (e) { console.error(e.message); process.exitCode = 1 }
}
