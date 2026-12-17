import { mkdir, writeFile, readFile, rename, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readInstalledSounds } from '../../src/server/sound-library.js'
import { cueIds, type Cue } from '../../src/shared/samples.js'
import { wallCutoff, wallMixSeconds } from '../../src/client/acoustics.js'
import { assets } from './platform.js'
import { gpu } from './gpu.js'
import type { Profile } from './preferences.js'
import type { Library, FromView } from './ipc.js'
import { silenced } from '../../src/client/profile.js'

// Imports are local player settings. A clip name is a display label only.
// The fixed cue key determines its file, including when resetting it.
export class Recordings {
  private bank = new Map<Cue, Buffer>()
  private imports = new Map<Cue, { label: string; wav: Buffer }>()
  private connected = false
  private directory: string
  constructor(private profile: Profile) {
    this.directory = join(profile.directory, 'Sounds')
  }
  get status(): Library {
    return {
      installed: [...this.bank.keys()],
      replaced: Object.fromEntries([...this.imports].map(([cue, s]) => [cue, s.label])),
      connected: this.connected,
      peak: this.connected ? gpu.audioInfo().meter : 0,
    }
  }
  private path(key: Cue) {
    if (!cueIds.includes(key)) throw Error('Unknown sound.')
    return join(this.directory, key + '.json')
  }
  private install(cue: Cue, data?: Buffer) {
    if (!this.connected) throw Error('Audio output is unavailable.')
    gpu.audioLoad(cueIds.indexOf(cue), data ?? new Uint8Array())
  }
  private async scan() {
    const found = new Map<Cue, Buffer>()
    const insert = (key: Cue, data: Buffer) => {
      found.set(key, data)
    }
    await readInstalledSounds(insert, join(assets, 'sounds'))
    await readInstalledSounds(insert)
    for (const cue of cueIds) {
      const data = found.get(cue)
      try {
        if (!this.imports.has(cue)) this.install(cue, data)
        if (data) this.bank.set(cue, data)
        else this.bank.delete(cue)
      } catch {
        this.bank.delete(cue)
      }
    }
  }
  async open() {
    try {
      gpu.audioOpen(wallCutoff, wallMixSeconds)
      this.connected = true
      await this.scan()
      for (const cue of cueIds) {
        try {
          const path = this.path(cue)
          if ((await stat(path)).size > 5700000) continue
          const { label, data } = JSON.parse(await readFile(path, 'utf8'))
          if (typeof label !== 'string' || !data) continue
          const wav = Buffer.from(data, 'base64')
          this.install(cue, wav)
          this.imports.set(cue, { label, wav })
        } catch {
          /* Absent or invalid preferences leave the installed sound active. */
        }
      }
      this.volume()
      console.log('AUDIO ' + JSON.stringify(gpu.audioInfo()))
    } catch (err) {
      console.warn('Audio unavailable. ' + (err instanceof Error ? err.message : err))
    }
  }
  volume(clear = false) {
    if (!this.connected) return
    const p = this.profile.prefs
    gpu.audioListen(p.muted ? 0 : p.volume, 0, clear || p.muted || !p.volume)
  }
  preview(key: Cue) {
    if (this.connected && !silenced(this.profile.prefs) && cueIds.includes(key))
      gpu.audioPlay(cueIds.indexOf(key), 0.8, 0, -1, 1)
  }
  async change(msg: Extract<FromView, { type: 'library' }>) {
    const { cue, name, data } = msg
    if (!cue) return this.scan()
    const path = this.path(cue)
    if (!data) {
      if (data !== undefined) throw Error('Empty recording.')
      await unlink(path).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
      this.imports.delete(cue)
      this.install(cue, this.bank.get(cue))
      return
    }
    if (data.length > 5600000 || !name?.toLowerCase().endsWith('.wav'))
      throw Error('Choose a WAV up to 4 MB.')
    const wav = Buffer.from(data, 'base64')
    const label = name.slice(-100)
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const tmp = path + '.' + randomUUID()
    try {
      await writeFile(tmp, JSON.stringify({ data, label }), { mode: 0o600, flag: 'wx' })
      this.install(cue, wav)
      await rename(tmp, path)
      this.imports.set(cue, { label, wav })
    } catch (err) {
      await unlink(tmp).catch(() => {})
      this.install(cue, this.imports.get(cue)?.wav ?? this.bank.get(cue))
      throw err
    }
  }
}
