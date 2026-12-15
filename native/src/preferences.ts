import { readFileSync, mkdirSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import { keysRevision, readPrefs, type Prefs } from '../../src/client/profile.js'
import type { Catalog } from '../../src/shared/content.js'
import { CommandError } from '../../src/shared/commands.js'

export class Profile {
  readonly directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'SkyTreads')
  readonly path = join(this.directory, 'profile.json')
  private stored: Prefs
  readonly prefs: Prefs
  constructor(c: Catalog) {
    this.stored = readPrefs(c, {
      getItem: () => (existsSync(this.path) ? readFileSync(this.path, 'utf8') : '{}'),
    })
    this.prefs = structuredClone(this.stored)
  }
  // Command-line overrides and private match invites are session-only.
  patch(change: Partial<Prefs>) {
    Object.assign(this.prefs, change)
    Object.assign(this.stored, change)
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 })
      const tmp = this.path + '.' + process.pid + '.tmp'
      writeFileSync(tmp, JSON.stringify({ ...this.stored, keysRevision }, null, 2) + '\n', {
        mode: 0o600,
        flag: 'wx',
      })
      renameSync(tmp, this.path)
      return true
    } catch {
      return false
    }
  }
}

// Only an explicit local command can export anything. A new file is
// created in the user's own directory, never over a previous export.
export function exportText(name: string, body: string) {
  if (basename(name) !== name || !name.match(/^[a-zA-Z0-9 _-][.a-zA-Z0-9 _-]*\.(txt|obj|json)$/))
    throw new CommandError('Choose a file name.')
  const dir = join(homedir(), 'SkyTreads', 'Exports')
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
