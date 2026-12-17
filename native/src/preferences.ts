import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import { keysRevision, readPrefs, type Prefs } from '../../src/client/profile.js'
import type { Catalog } from '../../src/shared/content.js'
import { CommandError } from '../../src/shared/commands.js'
import build from '../../src/shared/build.json' with { type: 'json' }

export const profileDirectory = join(
  process.env.XDG_CONFIG_HOME ||
    (process.platform === 'win32'
      ? process.env.APPDATA
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : undefined) ||
    join(homedir(), '.config'),
  build.nightly ? 'Beezers Nightly' : 'Beezers',
)
const profilePath = join(profileDirectory, 'profile.json')
// SDL needs the saved mode before the server supplies a catalog. Keep one
// snapshot so opening a window and validating preferences agree on startup.
export function profileSnapshot() {
  const source =
    build.nightly || existsSync(profilePath)
      ? profilePath
      : join(profileDirectory, '..', 'SkyTreads', 'profile.json')
  try {
    return readFileSync(source, 'utf8')
  } catch {
    return '{}'
  }
}
export function launchFullscreen(
  options: {
    fullscreen?: boolean
    windowed?: boolean
    hidden?: boolean
    offscreen?: boolean
    info?: boolean
    width?: string
    height?: string
  },
  snapshot: string,
) {
  if (options.fullscreen && options.windowed) throw Error('Choose either --fullscreen or --windowed')
  if (options.hidden || options.offscreen || options.info || options.windowed) return false
  if (options.fullscreen) return true
  if (options.width || options.height) return false
  try {
    return JSON.parse(snapshot)?.fullscreen !== false
  } catch {
    return true
  }
}
export class Profile {
  readonly directory = profileDirectory
  readonly path = profilePath
  private stored: Prefs
  readonly prefs: Prefs
  constructor(c: Catalog, snapshot = profileSnapshot()) {
    this.stored = readPrefs(c, { getItem: () => snapshot })
    this.prefs = structuredClone(this.stored)
  }
  // Command-line overrides and private match invites are session-only.
  private saveTimer?: NodeJS.Timeout
  private saving = Promise.resolve()
  private failed: () => void = () => undefined
  patch(change: Partial<Prefs>, onError: () => void = () => console.warn('Could not save preferences')) {
    Object.assign(this.prefs, change)
    Object.assign(this.stored, change)
    this.failed = onError
    // A slider or a key repeat can update several times per frame. Publish
    // changes in order, outside input handling, and drain them on shutdown.
    this.saveTimer ??= setTimeout(() => void this.flush(), 80)
  }
  flush() {
    if (!this.saveTimer) return this.saving
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const contents = JSON.stringify({ ...this.stored, keysRevision }, null, 2) + '\n'
    const failed = this.failed
    this.saving = this.saving.then(async () => {
      const tmp = this.path + '.' + randomUUID() + '.tmp'
      try {
        await mkdir(this.directory, { recursive: true, mode: 0o700 })
        await writeFile(tmp, contents, { mode: 0o600, flag: 'wx' })
        await rename(tmp, this.path)
      } catch {
        await unlink(tmp).catch(() => {})
        failed()
      }
    })
    return this.saving
  }
}

// Only an explicit local command can export anything. A new file is
// created in the user's own directory, never over a previous export.
export function exportText(name: string, body: string) {
  if (basename(name) !== name || !name.match(/^[a-zA-Z0-9 _-][.a-zA-Z0-9 _-]*\.(txt|obj|json)$/))
    throw new CommandError('Choose a file name.')
  const dir = join(homedir(), 'Beezers', 'Exports')
  const file = join(dir, name)
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(file, body, { flag: 'wx', mode: 0o600 })
  } catch {
    throw new CommandError(
      existsSync(file) ? 'Choose another name. That file exists.' : 'Could not export to ' + dir,
    )
  }
  return 'Exported ' + file
}
