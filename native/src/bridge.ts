import type { FromView, ToView, Library } from './ipc.js'
import { samples, type Cue } from '../../src/shared/samples.js'
import type { SoundPanel } from '../../src/client/ui/contract.js'
import { silenced, type Prefs } from '../../src/client/profile.js'

declare global {
  interface Window {
    beezersPanel?: { send(s: string): void; listen(listener: (input: ToView) => void): void }
    webkit: { messageHandlers: { beezers: { postMessage(s: string): void } } }
    onNativePacket: (input: ToView) => void
  }
}
export function tell(message: FromView) {
  if (window.beezersPanel) window.beezersPanel.send(JSON.stringify(message))
  else window.webkit.messageHandlers.beezers.postMessage(JSON.stringify(message))
}
export class NativeMixer implements SoundPanel {
  readonly local = true
  readonly canRoute = false
  readonly output = ''
  readonly clips = this
  readonly loaded = Promise.resolve()
  private pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>()
  private id = 0
  constructor(
    public status: Library,
    public prefs: Prefs,
  ) {}
  get available() {
    return !!this.installed || !!Object.keys(this.status.replaced).length
  }
  get installed() {
    return this.status.installed.length
  }
  get state(): SoundPanel['state'] {
    if (silenced(this.prefs)) return 'Muted'
    if (!this.status.connected) return 'Waiting for audio'
    return this.available ? 'Playing' : 'No WAVs'
  }
  meter() {
    tell({ type: 'meter', enabled: true })
    return { read: () => this.status.peak, close: () => tell({ type: 'meter', enabled: false }) }
  }
  unlock() {}
  async route() {}
  preview(cue: Cue) {
    if (!silenced(this.prefs)) tell({ type: 'preview', cue })
  }
  override(cue: Cue) {
    const name = this.status.replaced[cue]
    return name ? { name, saved: true } : undefined
  }
  get(cue: Cue) {
    return (
      this.override(cue) ??
      (this.status.installed.includes(cue) ? { name: samples[cue] + '.wav', saved: true } : undefined)
    )
  }
  private request(cue?: Cue, name?: string, data?: string) {
    const id = ++this.id
    return new Promise<void>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      tell({ type: 'library', cue, id, name, data })
    })
  }
  accept(msg: Extract<ToView, { type: 'audio' }>) {
    this.status = msg.status
    if (!msg.id) return
    const request = this.pending.get(msg.id)
    this.pending.delete(msg.id)
    if (!request) return
    if (msg.error) request.reject(Error(msg.error))
    else request.resolve()
  }
  refresh() {
    return this.request()
  }
  remove(cue: Cue) {
    return this.request(cue)
  }
  async set(cue: Cue, file: File) {
    if (!file.name.toLowerCase().endsWith('.wav') || file.size > 4194304)
      throw Error('Choose a WAV file up to 4 MB.')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(Error('Could not read WAV file.'))
      reader.readAsDataURL(file)
    })
    return this.request(cue, file.name, data)
  }
}
