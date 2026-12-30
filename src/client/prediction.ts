import { LocalLaunches } from './launches.js'
import { drivesThrough, droppablePower, powerState } from '../shared/flag-pairs.js'
import { removePower } from '../shared/power-state.js'
import { advanceReload, fitShotSlots, shotFlag } from '../shared/launch.js'
import { apertureTick, Playback, Suspensions } from './presentation.js'
import { displayShot } from './projectiles.js'
import { aimPoint, cockpit } from '../shared/vision.js'
import { clamp, dist, lerpPos, mix, wrap, clear } from '../shared/geometry.js'
import { driveTolerance, move, refit, insideCover } from '../shared/motion.js'
import { awaitingSpawn } from '../shared/pilots.js'
import {
  DT,
  HZ,
  neutral,
  type Arena,
  type Commands,
  type ControlPacket,
  type Frame,
  type GameEvent,
  type Pilot,
  type ViewPose,
} from '../shared/types.js'

// Keep two complete 256-event broadcasts across a missed render. If
// several arrive together, protect the listener and objectives first,
// then nearby effects. Present survivors in their original order.
export const pendingEventLimit = 512
export function trimEvents(events: GameEvent[], frame: Frame, selected: string) {
  if (events.length <= pendingEventLimit) return
  const viewer = frame.pilots.find((p) => p.id === selected) ?? frame.pilots[0]
  const ranked = events.map((e, i) => {
    const important =
      e.kind === 'take' ||
      e.kind === 'score' ||
      e.kind === 'charge' ||
      e.kind === 'return' ||
      (viewer && (e.who === viewer.id || e.other === viewer.id))
    const distance = important
      ? -1
      : viewer
        ? (viewer.x - e.x) ** 2 + (viewer.y - e.y) ** 2 + (viewer.z - e.z) ** 2
        : 0
    return { i, distance }
  })
  ranked.sort((a, b) => a.distance - b.distance || b.i - a.i)
  const keep = new Uint8Array(events.length)
  for (let i = 0; i < pendingEventLimit; i++) keep[ranked[i].i] = 1
  let write = 0
  for (let i = 0; i < events.length; i++) if (keep[i]) events[write++] = events[i]
  events.length = write
}

interface Sample {
  run: number
  localTick: number
  seq: number
  input: Commands
  endpoint?: ReturnType<typeof endpoint>
}
function endpoint({ x, y, z, yaw, pitch, zoned }: Pilot, age: number) {
  return { x, y, z, yaw, pitch, zoned, age }
}
function interpolate(next: Pilot, prev: Pilot | undefined, k: number) {
  if (!prev || prev.hp <= 0 || next.hp <= 0 || prev.placement !== next.placement || dist(next, prev) > 6)
    return next
  return {
    ...next,
    ...lerpPos(prev, next, k),
    pitch: mix(prev.pitch, next.pitch, k),
    bank: mix(prev.bank, next.bank, k),
    buried: mix(prev.buried, next.buried, k),
    yaw: wrap(prev.yaw + wrap(next.yaw - prev.yaw) * k),
  }
}

const emptyPose = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 })
const axes = ['x', 'y', 'z', 'yaw', 'pitch', 'bank'] as const

// Copy locally integrated state. Health, flags, status effects, ammo,
// scores and host placements are read from the current snapshot.
function drivingState(p: Pilot) {
  const {
    x,
    y,
    z,
    yaw,
    pitch,
    bank,
    vx,
    vy,
    vz,
    spin,
    jumps,
    grounded,
    gateCd,
    padCd,
    boost,
    desiredDrive,
    agilityTicks,
    dashCd,
    buried,
    zoned,
    passingFloor,
    phaseX,
    phaseY,
    phaseZ,
  } = p
  return {
    x,
    y,
    z,
    yaw,
    pitch,
    bank,
    vx,
    vy,
    vz,
    spin,
    jumps,
    grounded,
    gateCd,
    padCd,
    boost,
    desiredDrive,
    agilityTicks,
    dashCd,
    buried,
    zoned,
    passingFloor,
    phaseX,
    phaseY,
    phaseZ,
  }
}
function viewPose(p: Pilot, arena: Arena): ViewPose {
  const { from, yaw, pitch } = cockpit(p, arena)
  return { ...from, yaw: wrap(yaw), pitch }
}

export class Prediction {
  private readonly launches?: LocalLaunches
  private early?: ViewPose
  private earlyDoor?: ViewPose
  private droppedAt = 0
  private effectChanged = false
  onPreview: (event: GameEvent) => void = () => {}
  onCorrection?: (distance: number, radians: number) => void
  private history: Sample[] = []
  private snapshots: Frame[] = []
  private local?: Pilot
  private offset = emptyPose()
  private stepDelta = emptyPose()
  private rest?: { x: number; z: number }
  private heading?: number
  private playback = new Playback()
  private suspensions: Suspensions
  private localTick = 0
  private correctedThrough = 0
  private seq = 0
  private leftover = 0
  private sent?: Commands
  private lastSent = 0
  private run = 0
  private ahead?: { tick: number; state: Pilot }
  private alignment?: { run: number; offset: number }
  constructor(
    readonly arena: Arena,
    readonly id: string,
    public latest: Frame,
    private readonly transmit: (packet: ControlPacket) => void,
    private readonly paced = false,
    driverPoses = false,
  ) {
    if (driverPoses && paced && id) this.launches = new LocalLaunches(arena, id)
    this.suspensions = new Suspensions(arena)
    this.receive(latest, performance.now())
  }
  get driver() {
    return this.launches ? this.local : undefined
  }
  receive(f: Frame, time: number, resume = false): GameEvent[] {
    if (f.tick < this.latest.tick) return []
    const fresh = resume || f.round !== this.latest.round || f.stage !== this.latest.stage
    // The host released our controls during replay. Keep the sequence
    // number but resume from its position, even on the same placement.
    if (resume) {
      this.local = this.ahead = undefined
      this.leftover = 0
    }
    if (fresh) {
      this.history.length = 0
      this.snapshots.length = 0
      this.suspensions.reset()
      this.launches?.reset()
      this.droppedAt = 0
      this.early = this.earlyDoor = undefined
      this.zero()
      this.sent = undefined
      this.alignment = undefined
    }
    this.latest = f
    this.playback.observe(f.tick, time, fresh)
    this.snapshots.push(f)
    if (this.snapshots.length > 10) this.snapshots.shift()
    const authoritative = f.pilots.find((p) => p.id === this.id)
    if (!authoritative) return f.events
    // The old drive cannot bracket a new life, even when an entire death
    // and respawn happened between two snapshots. Send a fresh first step.
    if (
      this.local &&
      (this.local.placement !== authoritative.placement || !!this.local.hp !== !!authoritative.hp)
    ) {
      this.history.length = 0
      this.alignment = undefined
      this.sent = undefined
    }
    this.ahead = undefined
    const predicted = { ...authoritative }
    if (this.launches) {
      const events = this.launches.receive(f, predicted, time)
      const local = this.local
      if (
        local &&
        local.hp > 0 &&
        predicted.hp > 0 &&
        f.stage === 'play' &&
        !fresh &&
        predicted.placement === local.placement
      ) {
        // The second tick of an unchanged input has the same sequence
        // number. Compare the host to that exact step, never to the current
        // cockpit, which can be many tank lengths ahead at high latency.
        const ack = this.history.findLast(
          (h) => h.seq === authoritative.seq && h.endpoint?.age === authoritative.age,
        )
        const drive = this.correctDrive(local, authoritative, ack)
        Object.assign(predicted, drivingState(drive))
        if (
          predicted.teamFlag !== local.teamFlag ||
          predicted.flag !== local.flag ||
          !!predicted.slow !== !!local.slow
        )
          this.effectChanged = true
        if (this.droppedAt > predicted.seq) {
          Object.assign(predicted, powerState(local))
          predicted.pair = local.pair
          predicted.teamFlag = local.teamFlag
          fitShotSlots(predicted, this.arena)
          if (this.arena.catalog.flags[local.flag]?.use?.kind !== 'door') delete predicted.door
        }
        if (predicted.flag !== local.flag) {
          const flags = this.arena.catalog.flags
          refit(predicted, this.arena.map, flags[local.flag]?.motion, flags[predicted.flag]?.motion)
        }
        const lead = ack ? this.localTick - ack.localTick : 0
        this.launches.reload(predicted, lead, this.localTick)
        this.launches.door.draw(predicted, f.tick, time)
      } else {
        this.zero()
        this.early = this.earlyDoor = undefined
        this.droppedAt = 0
        predicted.slots = [...predicted.slots]
      }
      this.local = predicted
      return events
    }
    const ack = this.history.find((h) => h.seq === authoritative.seq)
    if (predicted.hp > 0 && f.stage === 'play' && ack) {
      // age counts host steps using the same input. Don't replay those held
      // steps a second time, even if the next command hasn't arrived yet.
      // A refresh of identical input can reach the host one tick earlier
      // or later. It did not change the motion. Preserve the tick mapping
      // for this stretch of driving to avoid a periodic speed correction.
      const offset = f.tick - ack.localTick - Math.max(0, authoritative.age - 1)
      // While both peers are parked, allow the host to retime the next
      // command. Keeping the old offset here would drop one tick of the
      // next movement, then put it back at the following snapshot.
      const idle =
        !ack.input.drive &&
        !ack.input.turn &&
        predicted.grounded &&
        !predicted.vx &&
        !predicted.vz &&
        !predicted.spin
      if (
        idle ||
        !this.alignment ||
        this.alignment.run !== ack.run ||
        Math.abs(offset - this.alignment.offset) > 2
      ) {
        this.alignment = { run: ack.run, offset }
      }
      let applied = f.tick - this.alignment.offset
      if (idle) {
        // A late first press can leave the host repeating a parked input.
        // Those extra idle steps cannot acknowledge the start of a new run.
        // Also keep an idle snapshot out of a future catch-up tick.
        const start = this.history.find((h) => h.localTick > ack.localTick && h.run !== ack.run)
        applied = Math.min(applied, start ? start.localTick - 1 : this.localTick)
      }
      // At a lower display rate the next render may run multiple ticks.
      // Install each server pose at its own step, never one frame early.
      if (applied > this.localTick && applied <= this.localTick + 5) {
        this.ahead = { tick: applied, state: predicted }
        return f.events
      }
      for (const h of this.history) if (h.localTick > applied) this.predict(predicted, h.input)
    } else if (predicted.hp > 0 && !authoritative.seq && !fresh) {
      for (const h of this.history.slice(-48)) this.predict(predicted, h.input)
    }
    this.reconcile(predicted, fresh)
    return f.events
  }
  private correctDrive(local: Pilot, host: Pilot, ack?: Sample) {
    if (!ack?.endpoint || ack.localTick <= this.correctedThrough) return local
    const at = ack.endpoint
    if (
      dist(at, host) <= driveTolerance.position &&
      Math.abs(at.y - host.y) <= driveTolerance.position &&
      Math.abs(wrap(at.yaw - host.yaw)) <= driveTolerance.angle &&
      Math.abs(at.pitch - host.pitch) <= driveTolerance.angle &&
      at.zoned === host.zoned
    )
      return local
    const corrected = { ...host }
    // Replay motion only. Endpoints already sent still describe the old
    // drive. Wait for an acknowledgement of a corrected step before
    // adjusting again, or both peers can chase each other's old poses.
    for (const h of this.history) if (h.localTick > ack.localTick) this.predict(corrected, h.input)
    this.correctedThrough = this.localTick
    this.onCorrection?.(
      Math.hypot(corrected.x - local.x, corrected.y - local.y, corrected.z - local.z),
      wrap(corrected.yaw - local.yaw),
    )
    this.zero()
    this.sent = undefined
    return corrected
  }
  private reconcile(predicted: Pilot, fresh = false) {
    if (
      this.local &&
      this.local.hp > 0 &&
      predicted.hp > 0 &&
      !fresh &&
      dist(this.local, predicted) < 3.6 &&
      Math.abs(this.local.y - predicted.y) < 3
    ) {
      this.onCorrection?.(
        Math.hypot(predicted.x - this.local.x, predicted.y - this.local.y, predicted.z - this.local.z),
        wrap(predicted.yaw - this.local.yaw),
      )
      for (const key of axes) this.offset[key] += this.local[key] - predicted[key]
      this.offset.yaw = wrap(this.offset.yaw)
      if (Math.hypot(this.offset.x, this.offset.z) > 4 || Math.abs(this.offset.yaw) > 1.4) this.zero()
    } else this.zero()
    this.local = predicted
  }
  private zero() {
    this.offset = emptyPose()
    this.stepDelta = emptyPose()
    this.rest = this.heading = undefined
  }

  private predict(body: Pilot, input: Commands) {
    const event = move(body, input, this.arena)
    // The host applies Q after this tick's movement. Replay the known
    // release at that same boundary, including on unacknowledged steps.
    if ((input.drop || input.pass) && body.teamFlag) {
      body.teamFlag = ''
      fitShotSlots(body, this.arena)
    } else if (input.drop && !body.handoff && !insideCover(body, this.arena)) {
      const drop = droppablePower(body, this.arena.catalog)
      if (drop) removePower(body, this.arena, drop)
    }
    return event
  }
  private sight(body: Pilot, fraction: number) {
    const rendered = { ...body }
    for (const key of axes) rendered[key] -= this.stepDelta[key] * (1 - fraction)
    return viewPose(rendered, this.arena)
  }
  private step(input: Commands, time: number, fraction: number) {
    if (!this.local || this.latest.stage !== 'play') return
    const prev = this.sent
    this.localTick++
    const body = this.local
    if (body.hp <= 0) {
      // A key can stay down through the death screen. Never let the host
      // apply it to a new tank while its spawn is still in flight. Older
      // hosts still expect a paced restart after the first life.
      if (input.identify)
        this.transmit({
          op: 'input',
          seq: ++this.seq,
          ...neutral(),
          identify: true,
          ...(this.paced && !awaitingSpawn(body) ? { step: this.localTick } : {}),
        })
      return
    }
    let launch: ViewPose | undefined
    if (this.launches) advanceReload(body)
    for (const key of axes) this.stepDelta[key] = body[key]
    const { flag, teamFlag } = body
    const event = this.predict(body, input)
    if (event.warp || dist(body, this.stepDelta) > 3.6) this.zero()
    else {
      for (const key of axes) this.stepDelta[key] = body[key] - this.stepDelta[key]
      this.stepDelta.yaw = wrap(this.stepDelta.yaw)
    }
    if (this.launches) {
      if (body.flag !== flag || body.teamFlag !== teamFlag) this.droppedAt = this.seq + 1
      const repeat = input.held && this.arena.catalog.flags[shotFlag(body, this.arena)]?.shot.repeat
      if (this.early) {
        launch = this.early
        this.launches.finishTap(this.seq + 1, body)
        this.early = undefined
        this.launches.reload(body, 0, this.localTick)
        input = { ...input, fire: true }
      } else if (input.fire || (repeat && body.cooldown <= 0)) {
        const view = this.sight(body, fraction)
        if (
          this.launches.start(body, view, this.latest, this.seq + 1, this.localTick, time, this.onPreview)
        ) {
          launch = view
          if (!input.fire) input = { ...input, fire: true }
        }
      }
      const fired = !!launch
      if (this.earlyDoor) {
        launch ??= this.earlyDoor
        this.launches.door.finishTap(body, launch)
        this.earlyDoor = undefined
        input = { ...input, use: true }
      } else if (input.use) {
        const view = launch ?? this.sight(body, fraction)
        if (this.launches.door.start(body, view, this.latest.tick, this.seq + 1, time, this.onPreview))
          launch = view
      }
      if (fired && body.charges === 1) {
        // Only remove the spent power. Leave the partner and the received
        // snapshot intact so a rejected trigger can be reconciled.
        for (const part of body.pair ?? [body]) {
          if (part.charges !== 1) continue
          this.droppedAt = this.seq + 1
          removePower(body, this.arena, part.flag)
        }
      }
    }
    if (
      !prev ||
      input.drive !== prev.drive ||
      input.turn !== prev.turn ||
      input.dash ||
      input.jump ||
      input.use ||
      input.drop
    ) {
      this.run = this.localTick
    }
    if (
      !prev ||
      this.localTick - this.lastSent >= 2 ||
      this.effectChanged ||
      input.fire ||
      input.fire !== prev.fire ||
      input.held !== prev.held ||
      input.use ||
      input.identify ||
      input.drive !== prev.drive ||
      input.turn !== prev.turn ||
      input.dash ||
      input.jump ||
      input.pass ||
      input.drop
    ) {
      this.sent = { ...input }
      this.lastSent = this.localTick
      this.effectChanged = false
      this.transmit({
        op: 'input',
        seq: ++this.seq,
        ...(this.paced ? { step: this.localTick } : {}),
        ...(this.launches
          ? {
              pose: {
                x: body.x,
                y: body.y,
                z: body.z,
                yaw: wrap(body.yaw),
                pitch: body.pitch,
                placement: body.placement ?? 0,
                seen: this.latest.tick,
              },
              ...(launch ? { launch } : {}),
            }
          : {}),
        ...input,
      })
    }
    this.history.push({
      run: this.run,
      input: { ...input },
      localTick: this.localTick,
      seq: this.seq,
      endpoint: this.launches ? endpoint(body, this.localTick - this.lastSent + 1) : undefined,
    })
    if (this.history.length > (this.launches ? 3 * HZ : 72)) this.history.shift()
    if (this.ahead && this.ahead.tick === this.localTick) {
      this.reconcile(this.ahead.state)
      this.ahead = undefined
    }
  }

  sample(
    time: number,
    dt: number,
    read: (until: number, grounded: boolean) => Commands,
    firePending = false,
    usePending = false,
  ): Frame {
    const before = this.localTick
    this.leftover = Math.min(this.leftover + dt, 0.1)
    while (this.leftover + 1e-10 >= DT) {
      // Only the last tick takes the latest available input. Earlier
      // steps must not apply a new release to time before the event.
      const remaining = this.leftover - DT
      const catchingUp = remaining + 1e-10 >= DT
      this.step(
        read(catchingUp ? time - remaining * 1000 : Infinity, !!this.local?.grounded),
        catchingUp ? time - remaining * 1000 : time,
        clamp(remaining / DT, 0, 1),
      )
      this.leftover = Math.max(0, this.leftover - DT)
    }
    const f = this.latest
    const target = this.playback.at(time)
    const queue = this.snapshots
    while (queue.length > 2 && queue[1].tick <= target) queue.shift()
    const a = queue[0],
      b = queue[1] ?? a
    const k = clamp((target - a.tick) / (b.tick - a.tick || 1), 0, 1)
    const result: Frame = { ...f, presentationTick: a.tick + (b.tick - a.tick) * k }
    result.pilots = b.pilots.map((p) => {
      if (p.id !== this.id || !this.local)
        return interpolate(
          p,
          a.pilots.find((o) => o.id === p.id),
          k,
        )
      // Interpolate the last complete step at the display refresh rate, keeping
      // a separate decaying correction for packets received between draws.
      const v = this.local
      const pose = { ...v }
      const fade = Math.exp(-dt * 14),
        remaining = 1 - this.leftover / DT
      // A newly revealed speed modifier can leave several host steps
      // to reconcile. Bound the extra speed instead of adding the whole
      // correction to the pickup frame.
      const gap = Math.hypot(this.offset.x, this.offset.z)
      const travel = gap > 0.002 ? Math.max(fade, 1 - (3.4 * dt) / gap) : fade
      for (const key of axes) {
        this.offset[key] *= key === 'x' || key === 'z' ? travel : fade
        pose[key] = v[key] - this.stepDelta[key] * remaining + this.offset[key]
      }
      // Stop motion and rotation independently. Do not drag sub-millimetre
      // network rounding through a long series of idle frames.
      if (
        v.grounded &&
        Math.abs(v.vx) + Math.abs(v.vz) < 1e-7 &&
        Math.hypot(this.offset.x, this.offset.z) < 0.002
      ) {
        this.offset.x = this.offset.z = 0
        if (!this.rest || dist(v, this.rest) > 0.002) this.rest = { x: v.x, z: v.z }
        pose.x = this.rest.x
        pose.z = this.rest.z
      } else this.rest = undefined
      if (Math.abs(v.spin) < 1e-7 && Math.abs(this.offset.yaw) < 0.00003) {
        this.offset.yaw = 0
        if (this.heading === undefined || Math.abs(wrap(v.yaw - this.heading)) > 0.00003) this.heading = v.yaw
        pose.yaw = this.heading
      } else this.heading = undefined
      pose.yaw = wrap(pose.yaw)
      pose.y = v.grounded && Math.abs(v.y - pose.y) < 0.0005 ? v.y : Math.max(0, pose.y)
      // Never smooth the eye through solid cover after a network correction.
      if (
        !v.zoned &&
        !drivesThrough(this.arena.catalog.flags[v.flag]?.motion) &&
        !clear(this.arena.map, aimPoint(pose, this.arena), 0.06, 0.11)
      ) {
        this.zero()
        return { ...v }
      }
      return pose
    })
    for (let i = 0; i < result.pilots.length; i++)
      result.pilots[i] = this.suspensions.settle(result.pilots[i], dt)
    this.suspensions.prune(result.pilots)
    const viewer = result.pilots.find((p) => p.id === this.id)
    // At high refresh a tap can arrive between ticks. Latch the visual now,
    // then send it with the very next step without reading other controls
    // early, advancing physics, or generating a second press.
    if (
      ((firePending && !this.early) || (usePending && !this.earlyDoor)) &&
      before === this.localTick &&
      this.launches &&
      this.local &&
      viewer &&
      viewer.hp > 0 &&
      f.stage === 'play'
    ) {
      const view = viewPose(viewer, this.arena)
      if (
        firePending &&
        !this.early &&
        this.launches.start(this.local, view, f, this.seq + 1, this.localTick + 1, time, this.onPreview)
      ) {
        this.early = view
        viewer.fired = viewer.protected = 0
        viewer.cooldown = this.local.cooldown
        viewer.reload = this.local.reload
      }
      if (
        usePending &&
        !this.earlyDoor &&
        this.launches.door.start(this.local, view, f.tick, this.seq + 1, time, this.onPreview)
      )
        this.earlyDoor = view
    }
    if (this.launches && this.local && viewer) {
      this.launches.door.draw(this.local, f.tick, time)
      this.launches.door.draw(viewer, apertureTick(result), time)
    }
    const previous = new Map(a.shots.map((q) => [q.id, q]))
    result.shots = []
    for (const q of b.shots) {
      // An acknowledged hit must not reappear in the delayed playback buffer.
      if (this.launches && q.owner === this.id && q.request) continue
      result.shots.push(displayShot(q, previous.get(q.id), k, b.events, this.arena, viewer))
    }
    this.launches?.draw(result.shots, f, time)
    result.teamFlags = f.teamFlags.map((item) => {
      const holder = result.pilots.find((p) => p.id === item.owner)
      return holder ? { ...item, x: holder.x, y: holder.y, z: holder.z } : item
    })
    return result
  }
}
