import {
  outline,
  type Outline,
  hullContact,
  drivingTop,
  hullRamp,
  hullSupport,
  currentFloor,
  hullClear,
  noseHeight,
} from './hull.js'
import { resistance } from './wetlands.js'
import { meshCeiling, meshGround, slideMesh } from './mesh-collision.js'
import { basePosition } from './layout.js'
import type { Flight, Layout } from './content.js'
import {
  angleTo,
  approach,
  blockTop,
  joinsCrest,
  clamp,
  distanceTo,
  local,
  rotate,
  travelGate,
  wrap,
} from './geometry.js'
import {
  LENGTH,
  WIDTH,
  TANK_RADIUS,
  DT,
  HEIGHT,
  position,
  type Arena,
  type Commands,
  type Motion,
  type Pilot,
  type Position,
} from './types.js'

// Explicit game-driven placements are the only updates that replace the
// local driving pose. Give map scripts, admin moves and tests the same API.
export function relocate(p: Pilot, transform: Partial<Motion>, extras?: Partial<Pilot>) {
  return Object.assign(p, transform, extras, { placement: (p.placement ?? 0) + 1 })
}

export function initialMotion(at: Position, yaw = angleTo(at, { x: 0, z: 0 })): Motion {
  return {
    ...position(at),
    yaw,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
    pitch: 0,
    bank: 0,
    grounded: true,
    jumps: 0,
    gateCd: 0,
    padCd: 0,
    boost: 0,
    dashCd: 0,
    zoned: false,
    buried: 0,
    passingFloor: undefined,
    phaseX: at.x,
    phaseY: at.y,
    phaseZ: at.z,
    slow: 0,
    surge: 0,
    jam: 0,
    marked: 0,
    hidden: 0,
  }
}
export const tickDown = (n: number) => (n <= DT + 1e-7 ? 0 : n - DT)
export function extents(mod?: Flight) {
  const scale = mod?.size ?? 1
  const height = mod?.height ?? scale
  return {
    r: WIDTH * 0.5 * scale * (mod?.width ?? 1),
    length: LENGTH * 0.5 * scale,
    radius: TANK_RADIUS * scale,
    blade: mod?.hitShape === 'blade',
    h: HEIGHT * height,
    height,
    scale,
    width: mod?.width ?? 1,
  }
}

// Project the hull out along the nearest separating axis. Remove only
// velocity into the wall. Shared by client prediction and authority.
function slide(body: Motion, map: Layout, hull: Outline, phase: boolean, origin?: Position, lift = 0) {
  const maxX = map.size[0] * 0.5 - hull.hx,
    maxZ = map.size[1] * 0.5 - hull.hz
  for (let iteration = 0; iteration < 14; iteration++) {
    let pushed = false
    if (Math.abs(body.x) > maxX) {
      body.x = clamp(body.x, -maxX, maxX)
      body.vx = 0
    }
    if (Math.abs(body.z) > maxZ) {
      body.z = clamp(body.z, -maxZ, maxZ)
      body.vz = 0
    }
    if (phase) return
    if (map.surface && slideMesh(body, hull, origin)) pushed = true
    let ramp = body.grounded ? hullRamp(map, body, hull) : undefined
    if (ramp && origin && Math.abs(drivingTop(map, origin, hull, ramp.block) - origin.y) > 0.025)
      ramp = undefined
    if (ramp) body.y = ramp.center
    for (const b of map.blocks) {
      if (body.y + hull.h <= b.floor + 0.001 || body.y >= b.floor + b.height - 0.001) continue
      const hit = hullContact(body, b, hull)
      if (!hit || hit.depth <= 0.000001) continue
      const height = blockTop(b, hit.v)
      // A wall can project us uphill. Re-evaluate the occupied ramp
      // at that point on the next iteration instead of treating its
      // vertical side as a second collision.
      if (body.y >= height - 0.001 || ramp?.block === b) continue
      if (ramp && ramp.leading >= height - 0.001 && joinsCrest(ramp.block, b)) continue
      if (!body.grounded && noseHeight(map, { ...body, y: body.y + lift }, hull, b) >= height - 0.001)
        continue
      // A corner reaching a lower slope cannot pull a tank through a
      // different rooftop that is still carrying the other tread.
      if (ramp && origin && b.kind !== 'ramp' && origin.y >= height - 0.001) {
        body.y = height
        continue
      }
      if (
        b.kind === 'ramp' &&
        origin &&
        !body.grounded &&
        origin.y >= blockTop(b, local(origin, b).z) - 0.01
      ) {
        body.y = Math.max(body.y, height - lift)
        continue
      }
      const { nx, nz, depth } = hit
      body.x += nx * (depth + 0.00001)
      body.z += nz * (depth + 0.00001)
      const closing = Math.min(0, body.vx * nx + body.vz * nz)
      body.vx -= closing * nx
      body.vz -= closing * nz
      pushed = true
    }
    if (!pushed) return
  }
  // Acute wedges can alternate between two projections. Resolve them
  // to the last free substep, without an oscillation on the next tick.
  if (origin && !hullClear(map, body, hull) && hullClear(map, origin, hull)) {
    Object.assign(body, origin)
    body.vx = body.vz = 0
  }
}

// If an expiring size or traversal effect would leave the player embedded,
// search the immediate area, then fall back to a known clear position.
export function unstick(p: Motion, map: Layout, m?: Flight) {
  const hull = outline(p.yaw, extents(m))
  if (hullClear(map, p, hull)) return
  const origin = position(p)
  slide(p, map, hull, false, origin)
  if (hullClear(map, p, hull)) return
  for (let radius = 0.5; radius <= 12; radius += 0.5)
    for (let i = 0; i < 16; i++) {
      const q = {
        x: origin.x + Math.cos((i * Math.PI) / 8) * radius,
        z: origin.z + Math.sin((i * Math.PI) / 8) * radius,
        y: origin.y,
      }
      if (hullClear(map, q, hull)) {
        Object.assign(p, q)
        return
      }
    }
  const last = { x: p.phaseX, y: p.phaseY, z: p.phaseZ }
  if (hullClear(map, last, hull)) {
    Object.assign(p, last)
    return
  }
  Object.assign(p, basePosition(map, 0))
}

// Changing a cosmetic, sensor or shot effect must never move the chassis.
// The same release step runs on predicted drops and on the host.
export function refit(p: Motion, map: Layout, before?: Flight, after?: Flight) {
  const previous = extents(before),
    next = extents(after),
    hull = outline(p.yaw, next)
  p.passingFloor = undefined
  if (after?.traverse !== 'gate') p.zoned = false
  if (!after?.bury) p.buried = 0
  if (before?.traverse && !after?.traverse && !hullClear(map, p, hull)) {
    const last = { x: p.phaseX, y: p.phaseY, z: p.phaseZ }
    if (hullClear(map, last, hull)) {
      Object.assign(p, last)
      p.vx = p.vz = p.vy = 0
      p.grounded = p.y <= hullSupport(map, p, hull) + 0.001
    } else unstick(p, map, after)
  }
  if (before?.agility && !after?.agility) p.surge = 0
  if (
    next.r > previous.r ||
    next.length > previous.length ||
    next.h > previous.h ||
    (before?.phaseDash && p.boost && !after?.phaseDash)
  )
    unstick(p, map, after)
}

// Measure the rise across the vehicle, so the sight transitions at both ends
// of a ramp. Both renderer and shot creation use this fixed-step pose.
function alignToGround(p: Motion, map: Layout, hull: Outline) {
  const plane = p.grounded ? hullRamp(map, p, hull, 0.025) : undefined
  const terrain = map.surface && p.grounded ? meshGround(p, hull) : undefined
  let pitch = 0,
    bank = 0
  if (terrain) {
    const { nx, ny, nz } = terrain
    pitch = Math.atan((nz * hull.x - nx * hull.z) / ny)
    bank = Math.atan((-(nx * hull.x + nz * hull.z) * Math.cos(pitch)) / ny)
  } else if (plane) {
    const { block: b, depth: z } = plane
    const reach = Math.max(0.001, plane.span * 0.883333)
    // A tread on a level road beside the ramp carries the chassis until
    // it leaves the road. Keep the sight level across this corner too.
    const level =
      p.y >= b.floor + b.height - 0.001 &&
      map.blocks.some(
        (deck) =>
          deck.kind !== 'ramp' &&
          Math.abs(deck.floor + deck.height - p.y) < 0.001 &&
          (hullContact(p, deck, hull)?.depth ?? 0) > 0.000001 &&
          !joinsCrest(b, deck),
      )
    const gradient = level
      ? 0
      : ((1 - plane.level) * (blockTop(b, z - reach) - blockTop(b, z + reach))) / (2 * reach)
    const angle = plane.yaw - p.yaw
    pitch = Math.atan(gradient * Math.cos(angle))
    bank = Math.atan(gradient * Math.sin(angle) * Math.cos(pitch))
  }
  // The suspension settles in a fraction of a second after a jump or crest.
  const settle = (a: number, b: number) => (Math.abs(a - b) < 0.00002 ? b : a + (b - a) * 0.32)
  p.pitch = settle(p.pitch, pitch)
  p.bank = settle(p.bank, bank)
}

export interface MotionEvents {
  jump?: boolean
  dash?: boolean
  land?: number
  warp?: boolean
  sink?: boolean
  pad?: Layout['pads'][number]['kind']
}
// The host integrates this once per tick. The client runs the same function
// on a copy of its acknowledged pose to hide round-trip steering delay.
export function insideCover(p: Position & Pick<Pilot, 'flag' | 'yaw'>, arena: Arena) {
  const m = arena.catalog.flags[p.flag]?.motion
  if (m?.traverse !== 'forward') return false
  return !hullClear(arena.map, p, outline(p.yaw, extents(m)))
}

export interface DriveSettings {
  flag: string
  banner: string
  slow: boolean
}

export function move(p: Pilot, input: Commands, arena: Arena, observed?: DriveSettings): MotionEvents {
  const { map, catalog, rules } = arena
  const tune = catalog.physics,
    flag = catalog.flags[p.flag],
    m = flag?.motion ?? {}
  // A pickup can change the drive ratio before its update arrives. Use the
  // settings seen at input time for movement. The current hull, traversal
  // permissions, interactions and combat still use the match's flag.
  const driveMod = observed ? (catalog.flags[observed.flag]?.motion ?? {}) : m
  const e: MotionEvents = {}
  const size = extents(m),
    { r, h } = size
  const start = position(p),
    wasGrounded = p.grounded
  const phasing = !!m.phaseDash && p.boost > 0
  const enclosed = insideCover(p, arena)
  if (m.traverse && !enclosed && !p.zoned) {
    p.phaseX = p.x
    p.phaseY = p.y
    p.phaseZ = p.z
  }
  const dug = p.buried > 0
  for (const key of [
    'gateCd',
    'padCd',
    'boost',
    'dashCd',
    'slow',
    'surge',
    'marked',
    'jam',
    'hidden',
  ] as const)
    p[key] = tickDown(p[key])

  const sign = driveMod.invert ? -1 : 1
  let drive = clamp(input.drive, -1, 1) * sign,
    turn = clamp(input.turn, -1, 1) * sign
  if ((driveMod.lock === 'forward' && drive < 0) || (driveMod.lock === 'reverse' && drive > 0)) drive = 0
  if ((driveMod.lock === 'right' && turn < 0) || (driveMod.lock === 'left' && turn > 0)) turn = 0
  if (enclosed) drive = Math.max(0, drive)
  const grip = p.grounded ? 1 : (driveMod.air ?? 0)
  const dash = tune.dashCooldown > 0 && p.grounded && input.dash && p.dashCd === 0 && p.boost === 0 && !p.slow
  if (dash) {
    p.dashCd = tune.dashCooldown / (m.dashRate ?? 1)
    p.boost = 0.32
    p.phaseX = p.x
    p.phaseY = p.y
    p.phaseZ = p.z
    e.dash = true
  }
  // Ground commands set velocity directly. In flight the velocity vector
  // travels independently of the yaw angle. Only a flight modifier can steer.
  if (grip > 0) {
    const traction = driveMod.traction ?? 1
    // The wheel brakes still act in a single tick. Only the drive ratio
    // changes across a bank, never the collision floor or cockpit height.
    const drag = p.grounded && p.y < 0.001 && !p.zoned ? resistance(map, p.x, p.z) : 0
    const desired =
      tune.turn * turn * (driveMod.turn ?? 1) * (dug ? (driveMod.burrowTurn ?? 0.55) : 1) * (1 - 0.45 * drag)
    p.spin =
      driveMod.traction !== undefined || tune.turnAcceleration
        ? approach(p.spin, desired, DT * (tune.turnAcceleration || 2) * traction * grip)
        : p.spin + (desired - p.spin) * grip
    if (driveMod.agility && !p.surge && p.grounded) {
      const along = p.vx * Math.sin(p.yaw) - p.vz * Math.cos(p.yaw)
      const request = Math.max(-tune.reverse, drive)
      if (Math.abs(request) > 0.12 && (Math.abs(along) < 0.12 || along * request < -2))
        p.surge = driveMod.agilityDuration ?? 0.53
    }
    const top =
      tune.speed *
      (1 - drag) *
      (driveMod.speed ?? 1) *
      (dug ? (driveMod.burrowSpeed ?? 0.52) : 1) *
      ((observed?.slow ?? !!p.slow) ? 0.52 : 1) *
      (p.surge ? (driveMod.agilitySpeed ?? 1.38) : 1) *
      ((observed?.banner ?? p.banner) ? tune.carrySpeed : 1)
    const speed = p.boost
      ? Math.min(64, top * 2.25 * (m.dashPower ?? 1))
      : top * Math.max(-tune.reverse, drive)
    // Evaluate heading halfway through the tick for equal left and right arcs.
    const bearing = p.yaw + p.spin * DT * 0.5
    const dx = Math.sin(bearing) * speed - p.vx
    const dz = -Math.cos(bearing) * speed - p.vz
    const factor =
      driveMod.accel !== undefined || driveMod.traction !== undefined || tune.acceleration
        ? Math.min(
            grip,
            ((tune.acceleration || 65) * DT * (driveMod.accel ?? 1) * grip * traction) /
              (Math.hypot(dx, dz) || 1),
          )
        : grip
    p.vx += dx * factor
    p.vz += dz * factor
  }
  const oldYaw = p.yaw
  if (p.spin) p.yaw = wrap(p.yaw + p.spin * DT)
  let hull = outline(p.yaw, size)

  // Use is a press, never queued in midair. Keep the launch velocity
  // in the horizontal plane and let ordinary gravity take over from here.
  if (input.use && flag?.use?.kind === 'descend' && p.grounded) {
    const deck = currentFloor(map, p, outline(oldYaw, size))
    if (deck.length) {
      p.passingFloor = deck
      p.grounded = false
      p.vy = -1.5
    }
  }
  if (
    !p.passingFloor &&
    (input.jump || (driveMod.bounce && p.grounded)) &&
    (p.grounded || p.jumps < (driveMod.jumps ?? 0)) &&
    (rules.jump || driveMod.lift !== undefined || driveMod.bounce) &&
    !enclosed &&
    driveMod.lift !== 0
  ) {
    if (!p.grounded) p.jumps++
    const driver = map.surface && p.grounded ? meshGround(p, hull)?.face.driver : undefined
    const impulse = tune.jump * (driveMod.lift ?? 1) + (driver?.[1] ?? 0)
    p.vy = !p.grounded && driveMod.air ? Math.max(p.vy, impulse + Math.min(0, p.vy)) : impulse
    p.grounded = false
    e.jump = true
  }
  // Keep the outer walls solid. Forward traversal stays on accessible
  // floors and ramps. A gate shift ignores solids until the next crossing.
  const through = m.traverse === 'forward' && (enclosed || drive > 0 || !p.grounded)
  const phase = (!!m.phaseDash && p.boost > 0) || p.zoned || through
  // A blocked turn stops precisely at contact. Do not push a stationary
  // driver sideways just because one corner swept through a wall.
  if (p.spin && !phase && !hullClear(map, p, hull) && hullClear(map, p, outline(oldYaw, size))) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 10; i++) {
      const k = (lo + hi) / 2
      if (hullClear(map, p, outline(oldYaw + p.spin * DT * k, size))) lo = k
      else hi = k
    }
    p.yaw = wrap(oldYaw + p.spin * DT * lo)
    p.spin = 0
    hull = outline(p.yaw, size)
  }
  if (phasing && !phase && !hullClear(map, p, hull)) {
    p.x = p.phaseX
    p.y = p.phaseY
    p.z = p.phaseZ
    p.vx = p.vz = 0
  }
  const acceleration = map.gravity * (driveMod.gravity ?? 1)
  let rise = p.vy * DT - 0.5 * acceleration * DT * DT
  // Bound displacement even for an authored dash or a paper-thin hull.
  const stride = map.surface ? Math.min(0.48, Math.max(0.04, Math.min(hull.r, hull.length) * 0.75)) : 0.48
  const steps = Math.max(1, Math.ceil((Math.hypot(p.vx, p.vz) * DT) / stride))
  for (let i = 0; i < steps; i++) {
    const before = i ? position(p) : start
    p.x += (p.vx * DT) / steps
    p.z += (p.vz * DT) / steps
    slide(p, map, hull, phase, phasing ? undefined : before, Math.max(0, rise))
  }
  const floor = phase && !through ? 0 : hullSupport(map, p, hull, p.passingFloor)
  // Time a level ledge departure from the last tread contact. Charging a
  // whole tick of gravity at the edge can put two identical full-speed
  // approaches on opposite sides of a suspended gate's lower boundary.
  let airborne = DT
  if (
    map.surface &&
    p.grounded &&
    !phase &&
    floor < p.y - 0.38 &&
    Math.abs(p.y - start.y) < 0.001 &&
    (p.x !== start.x || p.z !== start.z)
  ) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 9; i++) {
      const t = (lo + hi) / 2
      const at = { x: start.x + (p.x - start.x) * t, y: p.y, z: start.z + (p.z - start.z) * t }
      if (hullSupport(map, at, hull) >= p.y - 0.001) lo = t
      else hi = t
    }
    airborne *= 1 - lo
    rise = p.vy * airborne - 0.5 * acceleration * airborne * airborne
  }
  p.vy -= acceleration * airborne
  if (!phase && rise > 0 && map.surface) {
    const limit = meshCeiling(p, hull, rise)
    if (limit < rise - 1e-8) {
      p.vy = 0
      rise = limit
    }
  }
  if (!phase && rise > 0)
    for (const b of map.blocks) {
      if (
        b.floor > 0 &&
        p.y + h <= b.floor + 0.001 &&
        p.y + h + rise > b.floor &&
        (hullContact(p, b, hull)?.depth ?? 0) > 0.00001
      ) {
        p.vy = 0
        rise = b.floor - h - p.y
      }
    }
  p.y += rise
  // Follow descending ramps for a short step. Full drops still become jumps.
  p.grounded = p.y <= floor + 0.0001 || (p.grounded && p.vy <= 0 && p.y < floor + 0.38)
  if (p.grounded) {
    p.passingFloor = undefined
    if (!wasGrounded) e.land = -p.vy
    p.vy = 0
    p.y = floor
    p.jumps = 0
  }
  if (!p.gateCd) {
    const gate = travelGate(map, start, p, r)
    if (gate && m.traverse === 'gate' && hullClear(map, p, hull)) {
      p.zoned = !p.zoned
      p.gateCd = 0.46
      e.warp = true
    } else if (gate && m.traverse !== 'gate' && hullClear(map, gate.next, outline(p.yaw + gate.turn, size))) {
      const v = rotate(p.vx, p.vz, gate.turn)
      p.passingFloor = undefined
      Object.assign(p, gate.next)
      hull = outline(p.yaw + gate.turn, size)
      p.grounded = p.vy <= 0 && Math.abs(p.y - hullSupport(map, p, hull)) < 0.001
      p.vx = v.x
      p.vz = v.z
      p.yaw = wrap(p.yaw + gate.turn)
      p.gateCd = 0.46
      e.warp = true
    }
  }
  if (p.padCd === 0 && p.y < 0.35)
    for (const pad of map.pads) {
      if (distanceTo(p, pad.at) > pad.radius) continue
      if (pad.kind === 'lift') {
        p.vy = tune.jump * 1.4
        p.grounded = false
      }
      if (pad.kind === 'sprint') p.surge = 1.8
      if (pad.kind === 'wash') {
        p.jam = 0
        p.slow = 0
        p.marked = 0
      }
      p.padCd = pad.kind === 'repair' ? 5 : 1.25
      e.pad = pad.kind
      break
    }
  p.buried = approach(p.buried, (m.bury ?? 0) * Math.min(1, h / HEIGHT), DT * 3)
  if (!dug && p.buried > 0) e.sink = true
  alignToGround(p, map, hull)
  return e
}
