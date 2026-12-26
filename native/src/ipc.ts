import type { Catalog, Rules } from '../../src/shared/content.js'
import type { UpgradeState } from './updates.js'
export type { UpgradeState } from './updates.js'
import type { CommandInfo, Rank } from '../../src/shared/commands.js'
import type { ClientPacket, Frame, JoinRequest, Observer, WaitingRoom } from '../../src/shared/types.js'
import type { Cue } from '../../src/shared/samples.js'
import type { Adapter } from '../../src/client/render/gpu/profile.js'
import type { FrameHistory } from '../../src/client/frame-rate.js'
import type { Prefs } from '../../src/client/profile.js'
import type { Message, Feed, FlagNotice, Group, Panel } from '../../src/client/match-console.js'
import type { Shortcut } from '../../src/client/input.js'
import type { Review } from '../../src/client/match-stream.js'
import type { Screen } from '../../src/client/ui/home.js'
import type { IssueDevice } from '../../src/shared/issues.js'
import type { Welcome } from './network.js'

// Panel hit boxes and absolute pointer positions are fractions of the viewport.
export type Bounds = [left: number, top: number, right: number, bottom: number]
export interface AudioStatus {
  connected: boolean
  peak: number
}
export interface Live {
  frame: Frame
  usingGamepad: boolean
  watching: boolean
  review?: Review
  selected: string
  observers: Observer[]
  followingLeader: boolean
  ping: number
  group: Group
  feed?: Feed[]
  chat?: Message[]
  notice?: Feed
  messageAlert?: Feed
  flagAlertMs?: number
  flagNotice?: FlagNotice
  lastKnockout: string
  delayed: boolean
  pressure: number
  fps: number
  peak: number
  p95: number
  hz: number
  budget: number
  divisor: number
  debug: number
  rays: string
  fire: string
  plumes: number
  timings?: { stats: ReturnType<FrameHistory['summary']>; columns: FrameHistory['columns'] }
}
export type ToView =
  | { type: 'upgrade'; state: UpgradeState | null }
  | {
      type: 'hello'
      languages: string[]
      diagnostics: IssueDevice
      catalog: Catalog
      prefs: Prefs
      server: string
      alternate: boolean
      gpu: Adapter
      audio: AudioStatus
      fullscreen: boolean
    }
  | { type: 'loading'; map: string }
  | { type: 'begin'; welcome: Welcome; rules: Rules; practice: string; live: Live }
  | { type: 'options'; prefs: Prefs }
  | { type: 'commands'; list: CommandInfo[]; rank: Rank; history: string[] }
  | { type: 'full'; value: boolean }
  | { type: 'audio'; status: AudioStatus }
  | { type: 'panel'; panel: Panel; initial?: string; commands?: boolean; team?: boolean; to?: string }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { type: 'scroll'; lines: number }
  | { type: 'live'; live: Live }
  | { type: 'lobby'; error?: string }
  | { type: 'server'; catalog: Catalog; prefs: Prefs; url: string; code: string }
  | { type: 'waiting'; state: WaitingRoom['state'] }
  | { type: 'offline'; error: string }
export type PointerIcon = 'aim' | 'hover' | 'grab' | 'text'
export type FromView =
  | { type: 'cursor'; cursor: PointerIcon; turntable: boolean }
  | { type: 'upgrade'; action: 'start' | 'dismiss' }
  | { type: 'ready'; pixelRatio: number }
  | { type: 'quit' | 'fullscreen' | 'cancel' | 'leave' | 'painted' | 'openCreator' }
  | { type: 'screen'; screen: Screen }
  | { type: 'openHosting'; guide: boolean }
  | { type: 'displayTank'; model: string }
  | { type: 'join'; request: JoinRequest }
  | { type: 'server'; url: string; code: string }
  | { type: 'options'; patch: Partial<Prefs> }
  | { type: 'layout'; boxes: Bounds[]; field: boolean }
  | { type: 'panel'; panel: Panel }
  | { type: 'tab'; group: Group }
  | { type: 'client'; packet: ClientPacket }
  | { type: 'command'; text: string }
  | { type: 'tap'; key: string }
  | { type: 'touch'; drive: number; turn: number; fire: boolean; jump: boolean }
  | { type: 'shortcut'; key: Shortcut }
  | { type: 'observe'; id?: string }
  | { type: 'preview'; cue: Cue }
  | { type: 'meter'; enabled: boolean }
  | { type: 'health' }
  | { type: 'failure'; message: string }
