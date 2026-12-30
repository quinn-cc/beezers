import type { ModRef } from './mods.js'
import { rogue, roguePalette } from './teams.js'
import type { Door } from './door.js'
import type { CommandInfo, Rank } from './commands.js'
import type { Catalog, Defeat, Layout, Mode, Point, Rules, ShotMod } from './content.js'

export const HZ = 60
export const DT = 1 / HZ
export const AGILITY = { duration: 1, speed: 2.25, delta: 0.3 } as const
export const BROADCAST_EVERY = 3
export const PROTOCOL = 15
export const OFFLINE_VIEW_TIMEOUT_MS = 240_000
export const BASE_RADIUS = 8
export const GATE_RADIUS = 3.05
export const BEACON_RADIUS = 4.25
export const HEIGHT = 2.05
export const LENGTH = 6
export const WIDTH = 2.8
// A round clearance probe for map sites and paths. Drivers use oriented hulls.
export const CONTACT_RADIUS = WIDTH / 2
export const TANK_RADIUS = 0.72 * LENGTH
export const EYE_HEIGHT = 1.57
export const FLAG_RADIUS = 2.5
export const SHOT_RADIUS = 0.5
export const ROUND_READY = 3
export const INTERMISSION = 12

export const botLevels = {
  rookie: 'Rookie',
  pilot: 'Pilot',
  ace: 'Ace',
  neural: 'Neural',
} satisfies Record<Rules['difficulty'], string>

export const modeInfo: Record<Mode, { name: string; goal: number; unit: string; description: string }> = {
  capture: {
    name: 'Capture the Flag',
    goal: 5,
    unit: 'captures',
    description: 'Bring an enemy flag to your base to score. Carry your own flag home to return it.',
  },
  relay: {
    name: 'Sky Relay',
    goal: 3,
    unit: 'deliveries',
    description:
      'Collect the baton, charge it at any beacon, then race home. Pass it to a teammate to keep the charge.',
  },
  skirmish: {
    name: 'Team Battle',
    goal: 20,
    unit: 'knockouts',
    description: 'Hunt in formation. Each opponent you knock out earns your team a point.',
  },
  solo: {
    name: 'Free-for-All',
    goal: 12,
    unit: 'knockouts',
    description: 'Every driver is a Rogue. All tanks are grey and every knockout scores for you alone.',
  },
  crown: {
    name: 'Crown Run',
    goal: 60,
    unit: 'seconds',
    description: 'Carry the crown to score each second. Knock out the leader to make them drop it.',
  },
}

export function defaultGoal(defaults: Rules, mode: Mode) {
  return defaults.goal === 0 || mode === defaults.mode ? defaults.goal : modeInfo[mode].goal
}

export function individual(mode: Mode) {
  return mode === 'solo' || mode === 'crown'
}

export function goalLabel({ mode, goal }: Pick<Rules, 'mode' | 'goal'>) {
  if (!goal) return 'No score limit'
  const unit = modeInfo[mode].unit
  return goal + ' ' + (goal === 1 ? (mode === 'relay' ? 'delivery' : unit.slice(0, -1)) : unit)
}

export interface XZ {
  x: number
  z: number
}
export interface Position extends XZ {
  y: number
}
export interface Motion extends Position {
  vx: number
  vy: number
  vz: number
  yaw: number
  spin: number
  pitch: number
  bank: number
  grounded: boolean
  jumps: number
  gateCd: number
  padCd: number
  boost: number
  dashCd: number
  zoned: boolean
  /** Height removed from the top of the chassis. The base remains at y. */
  buried: number
  /** Coplanar supports being crossed on this descent, by map block index. */
  passingFloor?: readonly number[]
  phaseX: number
  phaseZ: number
  phaseY: number
  slow: number
  surge: number
  /** Previous requested speed in units of normal top speed, before terrain or contact. */
  desiredDrive: number
  agilityTicks: number
  jam: number
  marked: number
  hidden: number
}
export interface Commands {
  drive: number
  turn: number
  fire: boolean
  jump: boolean
  dash: boolean
  drop: boolean
  pass: boolean
  use?: boolean
  identify?: boolean
  held?: boolean
}
export function neutral(): Commands {
  return { drive: 0, turn: 0, fire: false, jump: false, dash: false, drop: false, pass: false }
}
export type Badge = '@' | '+'
export type HeadlightMode = 'auto' | 'on' | 'off'
export type Observer = { id: string; name: string; badge?: Badge }
export interface PowerState {
  flag: string
  duration: number
  charges: number
  shield: number
  repair: number
}
export interface Pilot extends Motion, PowerState {
  badge?: Badge
  headlights?: HeadlightMode
  id: string
  name: string
  team: string
  model: string
  bot: boolean
  hp: number
  respawn: number
  protected: number
  cooldown: number
  reload: number
  slots: number[]
  lock: string
  door?: Door
  queued: boolean
  /** When carrying two powers, flag is their joint key and the meters above
   * are totals or time to the next expiry. Each power keeps its own state. */
  pair?: [PowerState, PowerState]
  teamFlag: string
  handoff: number
  ramCd: number
  fired: number
  kills: number
  losses: number
  versus: Record<string, number>
  teamKills: number
  /** Score from special hits beyond the ordinary knockout and loss. */
  scoreAdjustment?: number
  points: number
  assists: number
  seq: number
  age: number
  // Changes only on host placements, never on ordinary delayed movement.
  placement?: number
}
export interface FlagFlight {
  path: 'drop' | 'arrive' | 'depart'
  start: number
  altitude: number
  landing: number
  launch?: number
}
export interface Pickup extends Position {
  /** Only the host and an active Identify holder know a loose flag's effect. */
  flag?: string
  id: number
  cooldown: number
  expires?: number
  flight?: FlagFlight
}
export interface TeamFlag extends Position {
  flight?: FlagFlight
  team: string
  owner: string
  home: Point
  charged: boolean
  reset: number
  vx: number
  vy: number
  vz: number
}
export interface Echo extends Position {
  id: string
  owner: string
  life: number
  yaw: number
  flag: string
}
export interface Shot extends Position {
  // Input sequence and pellet index correlate local visuals with confirmed flights.
  request?: number
  pellet?: number
  zoned?: boolean
  id: number
  owner: string
  team: string
  flag: string
  kind: NonNullable<ShotMod['kind']>
  yaw: number
  pitch: number
  life: number
  maxLife: number
  radius: number
  speed: number
  /** Positive counts are remaining reflections. Negative counts mean unrestricted. */
  bounces: number
  gateCd: number
}
export type EventKind =
  | 'fire'
  | 'land'
  | 'identify'
  | 'hit'
  | 'spark'
  | 'beam'
  | 'wave'
  | 'blast'
  | 'block'
  | 'bounce'
  | 'launch'
  | 'dash'
  | 'door'
  | 'warp'
  | 'sink'
  | 'drop'
  | 'grab'
  | 'squall'
  | 'clean'
  | 'score'
  | 'tag'
  | 'heal'
  | 'pass'
  | 'return'
  | 'charge'
  | 'take'
  | 'spawn'
  | 'leave'
  | 'join'
  | 'echo'
  | 'ready'
export type Combatant = Pick<Pilot, 'name' | 'team' | 'flag' | 'teamFlag'>
export interface GameEvent extends Position {
  /** A target at identification, or the shooter's loadout at launch. */
  source?: Combatant
  defeat?: Defeat
  /** World-space velocity at defeat, before releasing the victim's flag. */
  velocity?: Position
  /** Incoming direction from the shielded tank to the impact. */
  direction?: Position
  kind: EventKind
  who: string
  other?: string
  team?: string
  info?: string
  end?: Position
  segments?: number[]
  // The flight that produced a launch, impact, bounce or gate event.
  shot?: number
  request?: number
  value?: number
}
/** Public console text, independent of effect positions and loose pickup IDs. */
export interface BattleReport {
  team: string
  text: string
  /** UTF-16 lengths of the leading driver and optional trailing attacker. */
  nameLength?: number
  by?: { team: string; nameLength: number }
}
export interface Frame<T extends Pickup = Pickup> {
  // Fractional snapshot clock for purely visual interpolation.
  presentationTick?: number
  tick: number
  stage: 'ready' | 'play' | 'over'
  remaining: number
  round: number
  winner: string
  scores: Record<string, number>
  /** Captures by scoring team and flag team, reset with each CTF round. */
  captures?: Record<string, Record<string, number>>
  pilots: Pilot[]
  shots: Shot[]
  pickups: T[]
  teamFlags: TeamFlag[]
  echoes: Echo[]
  events: GameEvent[]
  reports?: BattleReport[]
}
export interface Arena {
  catalog: Catalog
  map: Layout
  rules: Rules
}
export interface WorldPreview {
  name: string
  description: string
  size: Point
  gravity: number
  bases: Point[]
  buildings: number
  gates: number
  pickups: number
  teams: { name: string; color: string }[]
  // Small schematic only for worlds outside the base catalog.
  sketch?: {
    sky: string
    horizon: string
    trim: string
    tile: string
    blocks: [number, number, number, number, number][]
  }
}
export interface RoomInfo {
  /** Counts in playableSides order, including independent drivers last. */
  sideCounts?: { humans: number; bots: number }[]

  /** Directory cards are invitations. Join and watch stay on the host's origin. */
  remote?: string
  title?: string
  /** Optional public credits and search aliases approved by the directory operator. */
  author?: string
  publicIPs?: string[]
  idle?: boolean
  mods: ModRef[]
  world: WorldPreview
  revision: string
  code: string
  rules: Rules
  private: boolean
  membersOnly?: boolean
  waiting?: { leader: string; ready: number }
  humans: number
  bots: number
  viewers: number
  stage: Frame['stage']
  remaining: number
}
export interface JoinRequest {
  op: 'join'
  version: number
  revision: string
  name: string
  team: string
  model: string
  action: 'quick' | 'public' | 'create' | 'join' | 'watch' | 'practice'
  code?: string
  rules?: Rules
  flag?: string
  lobby?: boolean
  /** Interactive clients choose a side on the connected socket before spawning. */
  chooseTeam?: boolean
  listed?: boolean
  mods?: string[]
}
export type LobbyInput =
  | { kind: 'watch' }
  | { kind: 'team'; team: string }
  | { kind: 'ready'; value: boolean }
  | { kind: 'start' }
  | { kind: 'chat'; text: string }
  | { kind: 'remove'; id: string }
export interface LobbyState {
  id: string
  leader: string
  code: string
  listed: boolean
  membersOnly: boolean
  rules: Rules
  members: {
    id: string
    name: string
    team: string
    model: string
    watch: boolean
    ready: boolean
  }[]
  chat: { id: number; name: string; text: string }[]
  error?: string
}
export interface TeamRoster {
  canWatch?: boolean
  title?: string
  rules: Rules
  players: Pick<Pilot, 'id' | 'team' | 'name' | 'bot'>[]
  error?: string
}
export interface WaitingRoom {
  state: LobbyState | TeamRoster
  send: (action: LobbyInput) => void
}
export interface ViewPose extends Position {
  yaw: number
  pitch: number
}
export interface DriverPose extends ViewPose {
  placement: number
  // Last world tick visible to the driver at this input.
  seen: number
}
export interface ControlPacket extends Commands {
  op: 'input'
  seq: number
  step?: number
  pose?: DriverPose
  // Center of the displayed cockpit and the direction at trigger time.
  launch?: ViewPose
}
export type ClientPacket =
  | JoinRequest
  | ControlPacket
  | { op: 'lobby'; action: LobbyInput }
  | { op: 'command'; line: string; team?: boolean; to?: string }
  | { op: 'refill' }
  | { op: 'headlights'; mode: HeadlightMode }
  | { op: 'ping'; time: number }
  | { op: 'chat'; to?: string; text: string; team: boolean }
export type RoomSettings = { physics: Catalog['physics']; gravity: number; rules: Rules }
export type CommandIndex = {
  commands: CommandInfo[]
  level: Rank
  /** Room-specific choices are separate from the public command catalog. */
  completions?: Record<string, { values: string[]; switches?: string[] }>
}
// The first roster can open a public view of the arena. Only a later
// welcome admits the driver and supplies their command permissions.
export interface RoomView {
  code: string
  id: string
  private: boolean
  frame: Frame
  settings?: RoomSettings
  paced?: boolean
  driverPoses?: boolean
}
export type ServerPacket =
  | { op: 'teams'; state: TeamRoster; preview?: RoomView }
  | { op: 'observers'; observers: Observer[] }
  | { op: 'lobby'; state: LobbyState }
  | ({ op: 'commands' } & CommandIndex)
  | ({ op: 'settings' } & RoomSettings)
  | {
      op: 'notice'
      lines: string[]
      kind?: 'info' | 'error' | 'chat' | 'highlight'
      sender?: string
      registered?: boolean
    }
  | {
      op: 'review'
      name: string
      status: 'load' | 'play' | 'loop' | 'pause' | 'stop'
      position: number
      duration: number
    }
  | { op: 'depart'; reason: string }
  | (RoomView & {
      op: 'welcome'
      console?: CommandIndex
      rules: Rules
      quick?: boolean
      watch: boolean
      observers?: Observer[]
    })
  | { op: 'frame'; frame: Frame }
  | { op: 'pong'; time: number }
  | { op: 'error'; message: string }
  | {
      op: 'chat'
      to?: string
      registered?: boolean
      id: string
      name: string
      team: boolean
      text: string
      action?: boolean
    }

export function alive(p: Pilot) {
  return p.hp > 0
}
export function hasTeam(team: string, mode: Mode) {
  return !!team && team !== rogue && !individual(mode)
}
export function canCarryObjective(team: string, mode: Mode) {
  return team !== rogue || mode === 'crown'
}
export function allied(a: Pick<Pilot, 'team' | 'id'>, b: Pick<Pilot, 'team' | 'id'>, mode: Mode) {
  return a.id === b.id || (hasTeam(a.team, mode) && a.team === b.team)
}
export function enabledFlags({ catalog, rules }: Arena) {
  return Object.values(catalog.flags).filter(
    (f) =>
      rules.flagSettings?.[f.id]?.enabled !== false &&
      (rules.flags === 'all' || (rules.flags === 'boosts' && !f.sticky)),
  )
}
export function teamFlagCode(c: Catalog, team: string) {
  if (team === '*') return '◇'
  const t = c.teams[team]
  return (t?.code ?? t?.name.slice(0, 1).toUpperCase() ?? '?') + '*'
}
export function paletteFor(c: Catalog, team: string) {
  if (team === rogue) return roguePalette
  return (
    c.palettes[c.teams[team]?.palette] ?? {
      id: 'gold',
      name: 'Gold',
      body: '#ffbb19',
      deep: '#b55400',
      light: '#fff7b0',
      hud: '#ffd23a',
    }
  )
}
export function pos(x: number, z: number, y = 0): Position {
  return { x, y, z }
}
export function at(p: Point, y = 0) {
  return pos(p[0], p[1], y)
}
export function position(p: Position) {
  return { x: p.x, y: p.y, z: p.z }
}
