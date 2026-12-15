import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import { keysRevision, readPrefs, type Prefs } from '../../src/client/profile.js'
import type { Catalog } from '../../src/shared/content.js'
import { CommandError } from '../../src/shared/commands.js'

export const profileDirectory = join(
  process.env.XDG_CONFIG_HOME ||
    (process.platform === 'win32'
      ? process.env.APPDATA
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : undefined) ||
    join(homedir(), '.config'),
  'Beezers',
)
export class Profile {
  readonly directory = profileDirectory
  readonly path = join(this.directory, 'profile.json')
  private stored: Prefs
  readonly prefs: Prefs
  constructor(c: Catalog) {
    // Read the old profile once on migration. Never rewrite or remove the original.
    const source = existsSync(this.path)
      ? this.path
      : join(profileDirectory, '..', 'SkyTreads', 'profile.json')
    this.stored = readPrefs(c, {
      getItem: () => (existsSync(source) ? readFileSync(source, 'utf8') : '{}'),
    })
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
