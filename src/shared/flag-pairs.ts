import type { Catalog, Flag, Flight, ShotMod } from './content.js'
import type { Arena, Pilot, PowerState } from './types.js'

export function freeFlagSlot(p: Pick<Pilot, 'flag' | 'teamFlag'>, arena: Arena) {
  if (!p.flag && !p.teamFlag) return true
  return !!arena.map.plugins?.includes('double-flags') && !p.flag.includes('+') && !(p.flag && p.teamFlag)
}

export function canTakePower(p: Pilot, arena: Arena, id: string) {
  return p.flag !== id && freeFlagSlot(p, arena)
}

export function droppablePower(p: Pilot, catalog: Catalog) {
  if (!p.flag) return
  if (!p.pair) return catalog.flags[p.flag]?.sticky ? undefined : p.flag
  const [first, last] = p.pair
  if (!catalog.flags[last.flag].sticky) return last.flag
  if (!catalog.flags[first.flag].sticky) return first.flag
}

export function powerState({ flag, duration, charges, shield, repair }: PowerState): PowerState {
  return { flag, duration, charges, shield, repair }
}

const soonest = (a: number, b: number) => (a && b ? Math.min(a, b) : a || b)
export function syncPair(p: Pilot) {
  if (!p.pair) return
  const [a, b] = p.pair
  p.shield = a.shield + b.shield
  p.duration = soonest(a.duration, b.duration)
  p.charges = soonest(a.charges, b.charges)
  p.repair = soonest(a.repair, b.repair)
}

export function drivesThrough(m?: Flight) {
  return m?.traverse === 'forward' || !!m?.alsoForward
}

// A joint key can never collide with a blueprint ID. Key order records which
// power to drop first. Resolve gameplay in the same order for either pickup.
export const pairKey = (first: string, second: string) => first + '+' + second

function combineMotion(a: Flight, b: Flight): Flight {
  const motion: Flight = { ...a, ...b }
  for (const key of [
    'speed',
    'turn',
    'accel',
    'traction',
    'gravity',
    'dashRate',
    'dashPower',
    'size',
    'height',
    'width',
  ] as const)
    if (a[key] !== undefined && b[key] !== undefined) motion[key] = a[key] * b[key]
  if (a.lift !== undefined && b.lift !== undefined) motion.lift = Math.max(a.lift, b.lift)
  if (a.traverse && b.traverse && a.traverse !== b.traverse) {
    motion.traverse = 'gate'
    motion.alsoForward = true
  }
  return motion
}

// A beam can't steer in flight, and a wave has no firing direction. In those
// cases send both weapons on one trigger, sharing the same slot and reload.
function separateWeapons(a: ShotMod, b: ShotMod) {
  if (a.effect === 'steal')
    return !!(b.kind || b.seek || b.transferPoints || b.teamCascade || b.cascadeRadius || b.wagerPoints)
  if (a.kind === 'wave' || a.kind === 'pod')
    return !!(b.kind || b.seek || b.through || b.bounces || b.inheritVertical)
  return (a.kind === 'beam' && !!(b.seek || b.inheritVertical)) || (!!a.through && !!b.bounces)
}

function combineShot(a: ShotMod, b: ShotMod): ShotMod {
  const shot = { ...a, ...b }
  for (const key of ['speed', 'range', 'cooldown'] as const)
    if (a[key] !== undefined && b[key] !== undefined) shot[key] = a[key] * b[key]
  if (a.bounces === -1 || b.bounces === -1) shot.bounces = -1
  if (a.pierce && a.visual) shot.visual = a.visual
  return shot
}

function combine(id: string, first: Flag, last: Flag): Flag {
  // Stable precedence for single-valued cosmetics. Keep the original order
  // for labels, status counters and the release key.
  const [a, b] = first.id < last.id ? [first, last] : [last, first]
  const combo: Flag = {
    id,
    name: first.name + ' + ' + last.name,
    code: first.code + '+' + last.code,
    description: first.description + ' ' + last.description,
    color: first.color,
    family: first.family,
    duration: soonest(a.duration, b.duration),
    sticky: a.sticky && b.sticky,
    components: [first, last],
    motion: combineMotion(a.motion, b.motion),
    shot: combineShot(a.shot, b.shot),
    sight: { ...a.sight, ...b.sight },
    chassis: { ...a.chassis, ...b.chassis, blank: a.chassis.blank && b.chassis.blank },
    audio: { ...a.audio, ...b.audio },
    use: a.use?.kind === 'door' ? a.use : (b.use ?? a.use),
    appearance: a.appearance ?? b.appearance,
  }
  if (a.appearance && b.appearance) {
    // Keep a single replacement chassis or barrel. Independent add-ons
    // (e.g. wings and a scanner) can share the same model.
    const left = a.appearance,
      right = b.appearance
    if (!(left.hideHull && right.hideHull) && !(left.hideNose && right.hideNose)) {
      combo.appearance = {
        ...left,
        ...right,
        flightOnly: left.flightOnly && right.flightOnly,
        modules: [...left.modules, ...right.modules.filter((m) => !left.modules.some((n) => n.id === m.id))],
      }
    }
  }
  if (separateWeapons(a.shot, b.shot) || separateWeapons(b.shot, a.shot)) {
    combo.weapons = b.shot.effect === 'steal' ? [b, a] : [a, b]
  }
  return combo
}

const tables = new WeakMap<Catalog['flags'], Catalog['flags']>()

// The host, browser and native client already resolve motion, sight, audio,
// projectile snapshots and models by flag key. Keep that path intact, but
// never enumerate derived powers as spawn choices, mod content or settings.
export function pairedFlags(flags: Catalog['flags']) {
  const cached = tables.get(flags)
  if (cached) return cached
  // Only missing keys reach the fallback. Stock flags and resolved pairs
  // remain ordinary properties on a cloneable object in the physics loop.
  const fallback = new Proxy(
    {},
    {
      get(target, id, receiver) {
        if (typeof id !== 'string' || !id.includes('+')) return Reflect.get(target, id, receiver)
        const [first, last, extra] = id.split('+')
        if (
          extra !== undefined ||
          first === last ||
          !Object.hasOwn(flags, first) ||
          !Object.hasOwn(flags, last)
        )
          return
        const pair = combine(id, flags[first], flags[last])
        Object.defineProperty(table, id, { value: pair })
        return pair
      },
    },
  )
  const table: Catalog['flags'] = Object.assign(Object.create(fallback), flags)
  tables.set(flags, table)
  tables.set(table, table)
  return table
}
