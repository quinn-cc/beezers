import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import app from '../../package.json' with { type: 'json' }
import trust from '../update-public.json' with { type: 'json' }
import build from '../../src/shared/build.json' with { type: 'json' }

// The update channel never follows a match server, a LAN address, a mod,
// a web view URL or a URL supplied in a manifest.
const origin = 'https://beezers.io/downloads/'
const key = createPublicKey({ key: Buffer.from(trust.ed25519, 'base64'), format: 'der', type: 'spki' })
const names = {
  windows: 'Beezers-Windows-x64.exe',
  mac: 'Beezers-macOS-arm64.pkg',
  linux: 'Beezers-Linux-x64.run',
  deb: 'Beezers-Linux-x64.deb',
} as const
export type Target = keyof typeof names
export interface UpgradeState {
  current: string
  version: string
  target: Target
  bytes: number
  percent: number
  problem?: 'verify' | 'install' | 'network'
  stage: 'available' | 'download' | 'install' | 'failed'
}
export interface Release {
  target: Target
  version: string
  bytes: number
  sha256: string
}

export function updateTarget(platform: string, arch: string, executable: string): Target | undefined {
  if (platform === 'win32' && arch === 'x64') return 'windows'
  if (platform === 'darwin' && arch === 'arm64') return 'mac'
  if (platform === 'linux' && arch === 'x64')
    return executable === '/usr/lib/beezers/Beezers' || executable === '/usr/bin/beezers' ? 'deb' : 'linux'
}

export function newer(candidate: string, installed: string) {
  const valid = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
  if (!valid.test(candidate) || !valid.test(installed)) return false
  const a = candidate.split('.').map(Number)
  const b = installed.split('.').map(Number)
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0
}

export function readRelease(
  raw: string,
  target: Target,
  current: string,
  publicKey: KeyObject = key,
): Release | undefined {
  const { signature, ...record } = JSON.parse(raw)
  if (
    typeof signature !== 'string' ||
    !/^[a-zA-Z0-9+/]{86}==$/.test(signature) ||
    !verify(null, Buffer.from(JSON.stringify(record)), publicKey, Buffer.from(signature, 'base64'))
  )
    throw Error('Untrusted update metadata.')
  const { version, files } = record
  if (typeof version !== 'string' || !newer(version, current)) return
  if (!Array.isArray(files)) throw Error('Missing download list.')
  const matches = files.filter((file) => file?.name === names[target])
  if (!matches.length) return
  const { bytes, sha256 } = matches[0]
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > 1024 ** 3 ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw Error('Invalid installer metadata.')
  return { target, version, bytes, sha256 }
}

async function readBounded(
  response: Response,
  limit: number,
  consume: (chunk: Uint8Array, bytes: number) => Promise<void>,
) {
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error('Unexpected download response.')
  }
  const reader = response.body.getReader()
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return bytes
      bytes += value.byteLength
      if (bytes > limit) throw Error('Download exceeded its declared size.')
      await consume(value, bytes)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

class VerificationError extends Error {}
const request = (file: string, signal: AbortSignal) =>
  fetch(origin + file, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal })

export async function checkUpdate(target: Target, signal: AbortSignal, current = app.version) {
  const response = await request('manifest.json', AbortSignal.any([signal, AbortSignal.timeout(5500)]))
  const chunks: Uint8Array[] = []
  await readBounded(response, 32768, async (chunk) => {
    chunks.push(chunk)
  })
  return readRelease(Buffer.concat(chunks).toString('utf8'), target, current)
}

export async function downloadUpdate(
  release: Release,
  root: string,
  signal: AbortSignal,
  report: (percent: number) => void,
  get = request,
) {
  const { target, bytes, sha256 } = release
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(root, 'setup-'))
  const temp = join(dir, 'partial')
  const file = join(dir, names[target])
  try {
    const hash = createHash('sha256')
    const handle = await open(temp, 'wx', 0o600)
    let percent = -1
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)])
      const response = await get(names[target], deadline)
      const total = await readBounded(response, bytes, async (chunk, size) => {
        deadline.throwIfAborted()
        hash.update(chunk)
        await handle.writeFile(chunk)
        const next = Math.floor((100 * size) / bytes)
        if (percent !== next) report((percent = next))
      })
      deadline.throwIfAborted()
      if (total !== bytes || hash.digest('hex') !== sha256)
        throw new VerificationError('Installer verification failed.')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, file)
    return file
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

// An OS installer can outlive the game. Only clean our own staging folders
// on later launches, never a user's Downloads directory.
async function cleanup(root: string) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^setup-[a-zA-Z0-9]{6}$/.test(entry.name)) continue
    const path = join(root, entry.name)
    if (Date.now() - (await stat(path)).mtimeMs > 86_400_000) await rm(path, { recursive: true, force: true })
  }
}

function run(program: string, args: string[], wait: boolean, cwd: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, { cwd, stdio: 'ignore', shell: false, detached: !wait })
    child.once('error', reject)
    if (wait)
      child.once('exit', (code) => {
        if (code === 0) resolve()
        else reject(Error('Installer did not complete.'))
      })
    else
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
  })
}

export async function installUpdate(target: Target, file: string, launch = run) {
  const dir = dirname(file)
  if (file !== join(dir, names[target])) throw Error('Wrong installer for this device.')
  switch (target) {
    case 'windows':
      await launch(file, [], false, dir)
      break
    case 'mac':
      await launch('/usr/bin/open', [file], true, dir)
      break
    case 'deb':
      await launch('/usr/bin/xdg-open', [file], true, dir)
      break
    case 'linux': {
      await chmod(file, 0o700)
      await launch('/bin/sh', [file, '--quiet'], true, dir)
      const base = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
      return join(base, 'beezers', 'Beezers')
    }
  }
}

export class DesktopUpdates {
  private controller?: AbortController
  private candidate?: Release
  private job?: Promise<void>
  private restart?: string
  private installing = false
  constructor(
    private root: string,
    private notify: (state: UpgradeState | null) => void,
    private quit: () => void,
  ) {}
  async check() {
    // Nightly is a separate installation. It must never invoke the stable installer.
    if (build.nightly) return
    const target = updateTarget(process.platform, process.arch, process.execPath)
    if (!target || this.controller) return
    const ctrl = (this.controller = new AbortController())
    void cleanup(this.root).catch(() => undefined)
    try {
      const release = await checkUpdate(target, ctrl.signal)
      if (ctrl.signal.aborted || !release) return
      this.candidate = release
      this.report('available')
    } catch {
      // Offline play and local hosts do not depend on the release service.
    }
  }
  private report(stage: UpgradeState['stage'], percent = 0, problem?: UpgradeState['problem']) {
    if (!this.candidate) return
    const { target, version, bytes } = this.candidate
    this.notify({ stage, current: app.version, version, target, bytes, percent, problem })
  }
  start() {
    if (!this.candidate || this.job) return
    const ctrl = (this.controller = new AbortController())
    this.job = this.apply(this.candidate, ctrl.signal).finally(() => {
      this.job = undefined
    })
  }
  private async apply(release: Release, signal: AbortSignal) {
    this.report('download')
    let installer: string | undefined
    let keep = false
    try {
      installer = await downloadUpdate(release, this.root, signal, (n) => this.report('download', n))
      signal.throwIfAborted()
      this.installing = true
      this.report('install', 100)
      this.restart = await installUpdate(release.target, installer)
      keep = release.target !== 'linux'
      this.quit()
    } catch (error) {
      if (!signal.aborted)
        this.report(
          'failed',
          0,
          error instanceof VerificationError ? 'verify' : installer ? 'install' : 'network',
        )
    } finally {
      this.installing = false
      if (installer && !keep)
        await rm(dirname(installer), { recursive: true, force: true }).catch(() => undefined)
    }
  }
  dismiss() {
    if (this.installing) return
    this.controller?.abort()
    this.candidate = undefined
    this.notify(null)
  }
  async close() {
    this.controller?.abort()
    await this.job
  }
  async relaunch() {
    if (this.restart) await run(this.restart, [], false, dirname(this.restart))
  }
}
