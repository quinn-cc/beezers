// The interface reads a snapshot of a match and sends player intent.
// Neither the arena renderer nor the socket belongs to the UI.
import type { Session } from '../session.js'
import type { Sound } from '../sound.js'
import type { Cue } from '../cues.js'
import type { FrameHistory } from '../frame-rate.js'
import type { ClientCommands } from '../commands.js'
import type { Adapter } from '../render/gpu/profile.js'
import type { Prefs } from '../profile.js'

type Sample = { name: string; saved: boolean }
export type SoundPanel = Pick<
  Sound,
  'meter' | 'unlock' | 'route' | 'output' | 'canRoute' | 'state' | 'preview'
> & {
  readonly local?: boolean
  clips: Pick<Sound['clips'], 'set' | 'remove' | 'refresh' | 'loaded' | 'available' | 'installed'> & {
    get(cue: Cue): Sample | undefined
    override(cue: Cue): Sample | undefined
  }
}

export type MatchView = Pick<
  Session,
  | 'arena'
  | 'change'
  | 'chat'
  | 'chatStart'
  | 'delayed'
  | 'error'
  | 'feed'
  | 'frame'
  | 'group'
  | 'lastKnockout'
  | 'left'
  | 'menuCommands'
  | 'notice'
  | 'panel'
  | 'ping'
  | 'practice'
  | 'review'
  | 'scroll'
  | 'send'
  | 'shortcut'
  | 'show'
  | 'teamChat'
  | 'to'
  | 'update'
  | 'watching'
  | 'observers'
  | 'observe'
  | 'followingLeader'
  | 'viewer'
  | 'welcome'
> & {
  controls: Pick<Session['controls'], 'tap' | 'touch' | 'holdFire'>
  commands: Pick<ClientCommands, 'history' | 'debug' | 'lookup' | 'rank' | 'run' | 'visible'>
  timings?: { history: Pick<FrameHistory, 'columns' | 'summary'> }
  engine: {
    prefs: Prefs
    counter: { fps: number; p95: number; peak: number }
    pacing: { hz: number; budget: number; divisor: number }
    canvas: { dataset: DOMStringMap }
    gpu: Adapter
    sound: SoundPanel
  }
}
