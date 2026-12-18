import type { FromView, ToView, AudioStatus } from './ipc.js'
import type { Cue } from '../../src/shared/samples.js'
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
  constructor(
    public status: AudioStatus,
    public prefs: Prefs,
  ) {}
  get state(): SoundPanel['state'] {
    if (silenced(this.prefs)) return 'Muted'
    if (!this.status.connected) return 'Waiting for audio'
    return 'Playing'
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
}
