import { DriverTrack, misplacedTrigger } from './driver.js'
import { botTank } from '../shared/garage.js'
import { advanceReload, shotFlag } from '../shared/launch.js'
import { awaitingSpawn, newPilot } from '../shared/pilots.js'
import { basePosition } from '../shared/layout.js'
import { allowsRogues, matchSides, playableSides, rogue, teamFull } from '../shared/teams.js'
import { activeCatalog } from '../shared/world.js'
import type { Catalog, Rules } from '../shared/content.js'
import { spawnPoint } from './spawn.js'
import { randomSeed } from '../shared/geometry.js'
import { initialMotion, move, relocate, tickDown } from '../shared/motion.js'
import {
  alive,
  at,
  HZ,
  INTERMISSION,
  neutral,
  ROUND_READY,
  type Commands,
  type ControlPacket,
  type Pilot,
} from '../shared/types.js'
import { standings } from '../shared/vision.js'
import { Bots } from './bots.js'
import { Combat } from './combat.js'
import { Flags } from './flags.js'
import { Objectives } from './objectives.js'
import type { SavedScores } from './saved-scores.js'
import type { TestDrive } from './practice.js'
import { State } from './state.js'
import { gameplayMods } from './mods.js'

const names = [
  'Pip',
  'Mochi',
  'Basil',
  'Rook',
  'Nimbus',
  'Juniper',
  'Dizzy',
  'Clover',
  'Echo',
  'Taro',
  'Kiko',
  'Finch',
  'Sol',
  'Wisp',
  'Fennel',
  'Fizz',
  'Flint',
  'Berry',
  'Lark',
  'Pixel',
  'Breeze',
  'Orion',
  'Rivet',
  'Rin',
]
// A drift guard, not the starting delay. Leave enough room for bursts of
// earlier-than-usual arrivals without resetting the clock mid-move.
const maxInputLead = 12

type Admission = { selection?: 'balance' | 'exact'; start?: 'spawn' | 'wait' }

type TimedInput = Commands &
  Partial<Pick<ControlPacket, 'pose' | 'launch' | 'step'>> & {
    request?: number
    driving?: boolean
    wait?: boolean
    seen?: number
  }
type ScheduledPacket = ControlPacket & TimedInput

function combineInput(previous: TimedInput | undefined, packet: ScheduledPacket): ScheduledPacket {
  const input = { ...packet }
  if (packet.pose) {
    input.driving = true
    input.seen = packet.pose.seen
    if (packet.fire) input.request ??= packet.seq
  }
  if (previous?.fire) {
    // A later steering packet can share this tick. Keep the origin and
    // acknowledgement of the actual press even when the button was released.
    input.launch = previous.launch
    input.request = previous.request
  }
  if (previous)
    for (const key of ['jump', 'dash', 'pass', 'drop', 'fire', 'use', 'identify'] as const)
      input[key] ||= !!previous[key]
  return input
}

function idleInput(q: ControlPacket) {
  return !(
    q.drive ||
    q.turn ||
    q.held ||
    q.jump ||
    q.dash ||
    q.drop ||
    q.use ||
    q.pass ||
    q.fire ||
    q.identify
  )
}

interface InputLine {
  offset: number
  step: number
  seq: number
  // Pose streams are ordered by client tick. Legacy lines use host ticks.
  driver?: { cursor: number; resume: number; slack: number }
  queue: { tick: number; packet: ScheduledPacket }[]
}
interface Held {
  input: TimedInput
  seq: number
  received: number
  fresh: boolean
}

export class Match extends State {
  lesson?: TestDrive
  savedScores?: SavedScores
  readonly flags = new Flags(this)
  readonly goals = new Objectives(this, (victim) => this.combat.eliminate(victim, 'capture'))
  readonly combat = new Combat(this, this.flags, this.goals)
  readonly bots = new Bots(this, () => this.combat.beamOrigins())
  private readonly triggerMods = gameplayMods(this)
  private readonly spawnRoll: () => number
  private held = new Map<string, Held>()
  private lines = new Map<string, InputLine>()
  private tracks = new WeakMap<Pilot, DriverTrack>()
  private readonly poseDrivers = new WeakSet<Pilot>()

  constructor(catalog: Catalog, rules: Rules, seed = 1) {
    rules = matchSides(rules)
    super(activeCatalog(catalog, rules), rules, seed)
    this.spawnRoll = randomSeed(seed ^ 0x66731aaf)
    this.restart(true)
  }
  get humans() {
    return this.frame.pilots.filter((p) => !p.bot)
  }
  paused = false
  countdown(seconds: number) {
    this.restart()
    this.frame.remaining = Math.max(0, seconds)
  }
  finishRound(scores = standings(this.frame, this)) {
    const f = this.frame
    f.winner = scores[0]?.score === scores[1]?.score ? '' : (scores[0]?.id ?? '')
    f.stage = 'over'
    f.remaining = INTERMISSION
    this.paused = false
    this.held.clear()
    this.lines.clear()
  }
  private restart(opening = false) {
    this.paused = false
    const f = this.frame
    this.savedScores?.reset()
    f.round++
    f.stage = opening ? 'play' : 'ready'
    f.remaining = opening ? this.rules.minutes * 60 : ROUND_READY
    f.winner = ''
    this.drainEvents()
    f.scores = Object.fromEntries(this.rules.teams.map((t) => [t, 0]))
    this.flags.reset()
    this.goals.reset()
    this.combat.reset()
    for (const p of f.pilots) {
      p.hp = 0
      p.versus = {}
      p.teamKills = p.kills = p.losses = p.assists = p.points = 0
      delete p.scoreAdjustment
      this.bots.remove(p.id)
    }
    for (const p of f.pilots) if (!awaitingSpawn(p)) this.spawn(p)
    if (this.lesson) for (const p of this.humans) this.lesson.prepare(p, true)
    if (!opening) this.emit('ready', at(this.map.relay), '')
  }
  private spawn(p: Pilot) {
    delete p.door
    delete p.pair
    const site = spawnPoint(this, p, this.spawnRoll)
    relocate(p, initialMotion(site.at, site.yaw), {
      hp: this.catalog.physics.health,
      respawn: 0,
      protected: this.catalog.physics.protection,
      cooldown: 0,
      reload: this.catalog.physics.reload,
      slots: Array<number>(this.catalog.physics.slots).fill(0),
      lock: '',
      queued: false,
      flag: '',
      duration: 0,
      charges: 0,
      shield: 0,
      repair: 0,
      teamFlag: '',
      handoff: 0,
      ramCd: 0,
      fired: 5,
      age: 0,
    })
    this.goals.spawned(p)
    if (!p.bot) {
      // Discard any queued or held commands with the old life. Acknowledge
      // their sequence numbers so they cannot be submitted a second time.
      p.seq = Math.max(p.seq, this.lines.get(p.id)?.seq ?? 0, this.held.get(p.id)?.seq ?? 0)
      this.releaseControls(p.id)
      this.tracks.set(p, new DriverTrack(p, this.frame.tick))
    }
    this.emit('spawn', p, p.id, { team: p.team })
  }
  private selectTeam(request: string, bot: boolean) {
    if (this.rules.mode === 'solo' || (request === rogue && allowsRogues(this.rules))) return rogue
    // Honour a human's choice to play independently. Automatic balancing
    // otherwise keeps regular teams even, with bots also filling Rogue slots.
    const sides = bot ? playableSides(this.rules) : this.rules.teams
    const counts = sides.map((team) => ({
      team,
      count: this.frame.pilots.filter((p) => p.team === team && (bot || !p.bot)).length,
    }))
    const min = Math.min(...counts.map((c) => c.count))
    if (this.rules.maxPerTeam && min >= this.rules.maxPerTeam && allowsRogues(this.rules)) return rogue
    const preferred = counts.find((c) => c.team === request)
    if (preferred && preferred.count <= min) return request
    return counts.find((c) => c.count === min)!.team
  }
  add(id: string, name: string, team: string, model: string, options: Admission = {}) {
    if (!Object.hasOwn(this.catalog.models, model)) throw new Error('Select a valid model.')
    return this.admit(id, name, team, model, options)
  }
  addBot(id: string, name: string, team = '', selection: Admission['selection'] = 'balance') {
    return this.admit(id, name, team, null, { selection })
  }
  private admit(
    id: string,
    name: string,
    team: string,
    model: string | null,
    { selection = 'balance', start = 'spawn' }: Admission,
  ) {
    if (this.player(id)) throw new Error('Pilot already exists.')
    const bot = model === null
    if (selection === 'exact' && !playableSides(this.rules).includes(team))
      throw Error('Choose a team in this room.')
    const selected = selection === 'exact' ? team : this.selectTeam(team, bot)
    if (teamFull(this.rules, this.frame.pilots, selected)) throw Error('That team is full.')
    if (
      !bot &&
      this.frame.pilots.length >= Math.min(this.rules.fill || this.rules.capacity, this.rules.capacity)
    ) {
      const replace =
        this.frame.pilots.find((p) => p.bot && p.team === selected) ?? this.frame.pilots.find((p) => p.bot)
      if (replace) this.remove(replace.id)
    }
    if (this.frame.pilots.length >= this.rules.capacity) throw new Error('This room is full.')
    const label = name.trim() || 'Pilot'
    let unique = label,
      dup = 2
    while (this.frame.pilots.some((p) => p.name.toLowerCase() === unique.toLowerCase()))
      unique = label.slice(0, 13) + ' ' + dup++
    const p = newPilot(
      selected === rogue ? at(this.map.relay) : basePosition(this.map, this.rules.teams.indexOf(selected)),
      id,
      unique,
      selected,
      model ?? botTank.id,
      bot,
    )
    if (start === 'spawn') this.spawn(p)
    else p.placement = 0
    this.frame.pilots.push(p)
    this.capture?.rosterChanged()
    this.emit('join', p, p.id, { info: p.name, team: p.team })
    return p
  }
  remove(id: string) {
    const p = this.player(id)
    if (!p) return
    this.goals.release(p)
    this.flags.clear(p)
    this.bots.remove(id)
    this.combat.remove(id)
    this.held.delete(id)
    this.lines.delete(id)
    for (const t of this.frame.pilots) {
      if (t.lock === id) t.lock = ''
      delete t.versus[id]
    }
    this.frame.pilots.splice(this.frame.pilots.indexOf(p), 1)
    this.capture?.rosterChanged()
    this.emit('leave', p, id, { info: p.name, team: p.team })
  }
  fill() {
    while (this.frame.pilots.length < this.rules.fill) {
      const label = names.find((n) => !this.frame.pilots.some((p) => p.name === n)) ?? 'Racer'
      this.addBot('b' + ++this.serial, label)
    }
  }
  releaseControls(id: string) {
    this.held.delete(id)
    this.lines.delete(id)
  }
  input(id: string, packet: ControlPacket) {
    const p = this.player(id)
    let line = this.lines.get(id)
    if (!p || p.bot || packet.seq <= (line?.seq ?? this.held.get(id)?.seq ?? p.seq)) return
    // Only a restart edge is meaningful between lives. Process it outside
    // the steering queue, including on clients which send keys while dead.
    if (!alive(p)) {
      this.releaseControls(id)
      p.seq = packet.seq
      if (this.frame.stage === 'play' && !packet.pose && packet.identify) p.queued = true
      return
    }
    // Older pose clients also send unplaced controls until the spawn
    // snapshot reaches them. Keep those packets out of the new life while
    // continuing to support clients that only send commands.
    if (packet.pose && packet.step) {
      this.poseDrivers.add(p)
      if (packet.pose.placement < (this.tracks.get(p)?.life ?? 0)) return
    } else if (this.poseDrivers.has(p)) return
    if (packet.step === undefined) {
      if (!line) this.latch(id, packet, this.frame.tick)
      return
    }
    if (this.frame.stage !== 'play' || (line && packet.step <= line.step)) return
    // Map the client's cadence onto the server clock. Two ticks of slack let
    // a short press and its release survive delivery in the same WebSocket
    // batch. The hint can never buy another simulation tick or move a tank.
    const now = this.frame.tick
    if (!line) {
      line = { offset: now + 3 - packet.step, step: 0, seq: 0, queue: [] }
      if (packet.pose) {
        line.driver = { cursor: packet.step - 1, resume: now + 3, slack: 27 }
      }
      this.lines.set(id, line)
    }
    if (line.driver) {
      // A reliable ordered WebSocket delivers every input edge. Preserve its
      // original duration even after a burst. Never process two moves in one
      // host tick, or let a sender fill an unbounded future queue.
      if (line.queue.length >= HZ) return
      line.queue.push({ tick: packet.step, packet })
      line.seq = packet.seq
      line.step = packet.step
      return
    }
    let tick = line.offset + packet.step
    // Restore slack between commands while parked. When the first press
    // itself is already late, carry its new start tick through the whole
    // run. Otherwise the release keeps the earlier clock and the server
    // cuts a step off the move. Never retime an active hold or its release.
    const prior = line.queue.at(-1)?.packet ?? this.held.get(id)?.input
    const earliest = now + (packet.drive || packet.turn ? 1 : 3)
    if (prior && !prior.drive && !prior.turn && tick >= now - 1 && tick < earliest) {
      tick = earliest
      line.offset = tick - packet.step
    }
    if (tick < now - 1 || tick > now + maxInputLead) {
      tick = now + 3
      line.offset = tick - packet.step
    }
    tick = Math.max(now + 1, tick, line.queue.at(-1)?.tick ?? 0)
    // At most one entry per future tick, bounded by maxInputLead. Keep the
    // latest direction (including a release) and all one-shot button edges.
    const tail = line.queue.at(-1)
    if (tail?.tick === tick) tail.packet = combineInput(tail.packet, packet)
    else line.queue.push({ tick, packet })
    line.seq = packet.seq
    line.step = packet.step
  }
  private latch(id: string, packet: ScheduledPacket, received: number) {
    const last = this.held.get(id)
    // A tap must survive another input arriving in the same server tick.
    const input = combineInput(last?.fresh ? last.input : undefined, packet)
    this.held.set(id, { seq: packet.seq, input, received, fresh: true })
  }
  private nextInput(p: Pilot): TimedInput {
    if (p.bot) return this.bots.think(p)
    const line = this.lines.get(p.id)
    const queue = line?.queue
    if (line?.driver && queue) {
      const now = this.frame.tick
      const stream = line.driver
      if (now < stream.resume || !queue.length) {
        // Never predict another step of steering past the last known pose.
        // Bound the wait so a disconnected driver still falls and lands.
        if (stream.slack >= 1 && alive(p)) {
          stream.slack--
          return { ...neutral(), wait: true }
        }
        return neutral()
      }
      stream.slack = Math.min(27, stream.slack + 0.2)
      // A parked driver can still be timing a warp. Skipping idle steps
      // between the two presses would land them short of the visible ring.
      if (!p.door && p.grounded && !p.vx && !p.vz && !p.spin) {
        while (queue.length > 3 && idleInput(queue[0].packet) && idleInput(queue[1].packet)) {
          stream.cursor = queue.shift()!.tick
        }
      }
      const next = queue[0]
      if (next.tick === stream.cursor + 2 && this.held.has(p.id)) {
        // An unchanged command is normally transmitted every second step.
        // Only repeat it once the following timestamp confirms the gap.
        stream.cursor++
        const last = this.held.get(p.id)!
        last.received = now - 2
      } else {
        stream.cursor = next.tick
        this.latch(p.id, queue.shift()!.packet, now - 1)
      }
    } else
      while (queue?.length && queue[0].tick <= this.frame.tick) {
        this.latch(p.id, queue.shift()!.packet, this.frame.tick - 1)
      }
    const held = this.held.get(p.id)
    if (!held) return neutral()
    p.seq = held.seq
    p.age = this.frame.tick - held.received
    held.fresh = false
    if (p.age > HZ * 0.45) return neutral()
    const cmd = { ...held.input }
    held.input.jump = held.input.dash = held.input.drop = held.input.pass = false
    held.input.fire = held.input.use = held.input.identify = false
    held.input.pose = held.input.launch = held.input.request = undefined
    if (cmd.pose && cmd.pose.placement !== (p.placement ?? 0)) {
      // Commands can already be on the wire when the host moves a driver.
      // Keep non-aimed edges from this life (e.g. Q directly after a warp).
      // A trigger aimed before the warp cannot launch at the new location.
      const life = this.tracks.get(p)?.life ?? 0
      if (cmd.pose.placement < life || cmd.pose.placement > (p.placement ?? 0)) {
        held.input = neutral()
        return neutral()
      }
      cmd.pose = cmd.launch = undefined
    }
    return cmd
  }
  private stepPilot(p: Pilot) {
    if (p.door && this.frame.tick >= p.door.expires) delete p.door
    const resting = this.lesson?.resting(p)
    const cmd: TimedInput = resting ? neutral() : this.nextInput(p)
    if (!alive(p)) {
      p.respawn = tickDown(p.respawn)
      if (cmd.identify) p.queued = true
      if (!p.respawn && (p.bot || p.queued || (!this.catalog.physics.manualRestart && !awaitingSpawn(p)))) {
        this.spawn(p)
        if (!p.bot) this.lesson?.prepare(p, true)
      }
      return
    }
    p.protected = tickDown(p.protected)
    advanceReload(p)
    p.ramCd = tickDown(p.ramCd)
    p.handoff = tickDown(p.handoff)
    const old = this.catalog.flags[p.flag]
    const track = this.tracks.get(p)
    const settings = track?.motion(p, this.frame.tick, cmd.seen)
    const e = cmd.wait ? {} : move(p, cmd, this, settings)
    const accepted = cmd.pose && cmd.step && track?.accept(p, this, cmd.pose, this.frame.tick)
    if (e.warp) this.emit('warp', p, p.id, { team: p.team, info: old?.id })
    if (e.sink && old?.audio?.sink) this.emit('sink', p, p.id, { team: p.team, info: old.id })
    if (e.jump || e.pad === 'lift')
      this.emit('launch', p, p.id, { info: e.pad === 'lift' ? '@lift' : old?.id })
    if (e.dash) {
      this.emit('dash', p, p.id, { team: p.team })
      switch (old?.chassis.onDash) {
        case 'echo':
          this.combat.decoy(p)
          break
        case 'mine':
          this.combat.mine(p)
          break
        case 'pulse':
          p.protected = 0
          this.combat.pulse(p, 7)
          break
        case 'heal':
          this.heal(p)
          break
      }
    }
    if (e.land && e.land > 8) {
      this.emit('land', p, p.id, { value: e.land })
      switch (old?.chassis.onLand) {
        case 'boost':
          p.surge = 1.4
          break
        case 'pulse':
          p.protected = 0
          this.combat.pulse(p, 8)
          break
        case 'repair':
          this.heal(p)
          break
      }
    }
    if (e.pad === 'repair') this.heal(p)
    if (cmd.pass || (cmd.drop && p.teamFlag)) this.goals.release(p, cmd.pass)
    const pickup = this.flags.update(p, cmd.drop, e.pad === 'wash')
    this.triggerMods?.(p, e, pickup)
    if (cmd.drop || cmd.pass) track?.released(p, this.frame.tick)
    this.combat.ram(p)
    const placement = p.placement ?? 0
    const misplaced =
      cmd.driving &&
      (cmd.fire || cmd.use) &&
      (!cmd.pose ||
        cmd.pose.placement !== placement ||
        (!accepted && misplacedTrigger(p, this, cmd.pose, cmd.launch)))
    const view = accepted ? cmd.launch : undefined
    const skipDoor = misplaced && this.catalog.flags[p.flag]?.use?.kind === 'door'
    const use = cmd.use && !skipDoor ? this.combat.use(p, view) : undefined
    const report = cmd.identify ? this.combat.identify(p) : use
    if (p.bot && report?.kind === 'identify') this.bots.announcement(p, report.other)
    const shot = this.catalog.flags[shotFlag(p, this)]?.shot
    // A second portal press can also move the pilot on the firing tick.
    const trigger = cmd.fire && !misplaced && (!cmd.driving || placement === (p.placement ?? 0))
    if (
      !resting &&
      !(p.bot && this.lesson?.holdFire()) &&
      (trigger || shot?.automatic || (!cmd.driving && cmd.held && shot?.repeat))
    )
      this.combat.fire(p, cmd.request, view)
  }
  advance() {
    const f = this.frame
    f.tick++
    // Ready and intermission always count down, even in a score-only match.
    if (f.stage === 'play' && this.rules.minutes === 0) f.remaining = 0
    else if (!this.paused) f.remaining = tickDown(f.remaining)
    if (f.stage === 'ready') {
      if (!f.remaining) {
        f.stage = 'play'
        f.remaining = this.rules.minutes * 60
      }
      return
    }
    if (f.stage === 'over') {
      if (!f.remaining) this.restart()
      return
    }
    this.combat.beginStep()
    // Rotate priority for contested simultaneous pickups.
    for (let i = 0; i < f.pilots.length; i++) this.stepPilot(f.pilots[(i + f.tick) % f.pilots.length])
    this.combat.update()
    this.flags.time()
    this.goals.update()
    const expired = this.rules.minutes > 0 && f.remaining === 0
    if (!expired && !this.rules.goal) return
    const scores = standings(f, this)
    if (expired || (scores[0]?.score ?? 0) >= this.rules.goal) this.finishRound(scores)
  }
  drainEvents() {
    this.frame.events = []
    this.frame.reports = undefined
  }
}
