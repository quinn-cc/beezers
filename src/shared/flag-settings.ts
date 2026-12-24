import { flagFields, flagSchema, type Catalog, type Flag, type FlagSettings, type Rules } from './content.js'
import { warpHeight } from './flag-flight.js'
import { AGILITY } from './types.js'
import type { z } from 'zod'

type Group = keyof typeof flagFields
type Value = number | boolean
type Display = [string, string?]
type Labels = { [G in Group]: Record<keyof NonNullable<FlagSettings[G]>, Display> }
const labels: Labels = {
  motion: {
    speed: ['Speed multiplier', '×'],
    turn: ['Turn multiplier', '×'],
    accel: ['Acceleration', '×'],
    traction: ['Traction', '×'],
    gravity: ['Gravity multiplier', '×'],
    lift: ['Jump impulse', '×'],
    air: ['Air control', '×'],
    jumps: ['Flaps per jump'],
    dashRate: ['Dash rate', '×'],
    dashPower: ['Dash power', '×'],
    bounce: ['Auto jump'],
    invert: ['Invert controls'],
    phaseDash: ['Phase through walls on dash'],
    bury: ['Burrow depth', 'm'],
    burrowSpeed: ['Buried speed', '×'],
    burrowTurn: ['Buried turn speed', '×'],
    agility: ['Boost on abrupt speed changes'],
    agilityDuration: ['Boost duration', 's'],
    agilitySpeed: ['Boost speed', '×'],
    size: ['Size', '×'],
    height: ['Height', '×'],
    width: ['Width', '×'],
  },
  shot: {
    teamCascade: ['Team cascade'],
    transferPoints: ['Points per hit'],
    wagerPoints: ['Points at stake per kill'],
    cascadeRadius: ['Cascade radius', 'm'],
    inheritVertical: ['Inherit vertical velocity'],
    crossZone: ['Cross zones'],
    passCloaked: ['Pass through cloaked tanks'],
    allowFriendlyTransfer: ['Transfer to teammates'],
    recovery: ['Recovery time', 's'],
    speed: ['Shot speed', '×'],
    range: ['Shot range', '×'],
    cooldown: ['Reload time', '×'],
    slots: ['Shot slots'],
    interval: ['Time between shots', 's'],
    damage: ['Hit damage'],
    count: ['Shots per launch'],
    spread: ['Spread', '°'],
    bounces: ['Bounces (−1 for unlimited)'],
    reflectionLimit: ['Ricochet limit (−1 for unlimited)'],
    through: ['Shoot through walls'],
    pierce: ['Pierce targets'],
    seek: ['Guidance turn rate', 'rad/s'],
    startRadius: ['Starting radius', 'm'],
    radius: ['Blast radius', 'm'],
    areaLife: ['Blast lifetime', 's'],
    armingDelay: ['Arming delay', 's'],
    repeat: ['Repeat while held'],
    silent: ['Hide shots from radar'],
    cloaked: ['Hide shots from sight'],
    automatic: ['Continuous fire'],
  },
  chassis: {
    shield: ['Hits absorbed'],
    repair: ['Repair interval', 's'],
    ram: ['Crush damage'],
  },
  sight: {
    reveal: ['Reveal hidden tanks'],
    identify: ['Identify flags'],
    disguise: ['Disguise paint'],
    radarDisguise: ['Disguise on radar'],
    noBlip: ['Hide tank from radar'],
    fov: ['Field of view', '°'],
    haze: ['Haze'],
    coverDistortion: ['Distort cover'],
    colorWash: ['Color wash'],
  },
  use: {
    speedScale: ['Portal speed', '×'],
    speed: ['Portal speed', 'm/s'],
    range: ['Portal range', 'm'],
    inheritVertical: ['Portal inherits vertical speed'],
    through: ['Warp through walls'],
    hitZoned: ['Portal hits zoned tanks'],
    radius: ['Portal radius', 'm'],
    glow: ['Portal glow'],
  },
  release: {
    height: ['Drop height', 'm'],
    grabs: ['Pickups before removal'],
  },
}
export type FlagControl = {
  group?: Group
  key: string
  label: string
  unit?: string
} & ({ initial: number; min: number; max: number; integer: boolean } | { initial: boolean })

// Derive the editor and the server allowlist from the same approved flag.
// A mod's own numeric and switch fields appear without a special-case ID.
export function flagControls(flag: Flag) {
  const fields: FlagControl[] = [{ key: 'enabled', initial: true, label: 'Spawn this flag' }]
  function group(name: Group, values: Record<string, unknown>) {
    const schemas: Record<string, z.ZodOptional<z.ZodNumber | z.ZodBoolean>> = flagFields[name].shape
    const names: Record<string, Display> = labels[name]
    for (const [key, initial] of Object.entries(values)) {
      if (!Object.hasOwn(names, key)) continue
      // A tracer or penetrating shot that explicitly stops on contact
      // keeps that rule even in rooms with ricochets or mirror walls.
      if (
        name === 'shot' &&
        key === 'bounces' &&
        initial === 0 &&
        (flag.shot.through || flag.shot.kind === 'beam')
      )
        continue
      const [label, unit] = names[key]
      if (typeof initial === 'boolean') fields.push({ group: name, key, label, initial })
      else if (typeof initial === 'number') {
        const schema = schemas[key].unwrap()
        if (!('minValue' in schema)) continue
        const limit = name === 'shot' && (key === 'speed' || key === 'range') && flag.shot.kind !== 'beam'
        const seeking =
          name === 'shot' &&
          key === 'seek' &&
          (flag.use?.kind === 'lock' || flag.shot.armingDelay !== undefined)
        fields.push({
          group: name,
          key,
          label,
          unit,
          initial,
          min: seeking ? 0.01 : schema.minValue!,
          max: limit ? 5 : schema.maxValue!,
          integer: schema.isInt,
        })
      }
    }
  }
  const motion = flag.motion
  group('motion', {
    ...motion,
    ...(motion.bury
      ? { burrowSpeed: motion.burrowSpeed ?? 0.52, burrowTurn: motion.burrowTurn ?? 0.55 }
      : {}),
    ...(motion.agility
      ? {
          agilityDuration: motion.agilityDuration ?? AGILITY.duration,
          agilitySpeed: motion.agilitySpeed ?? AGILITY.speed,
        }
      : {}),
    ...(motion.jumps !== undefined ? { gravity: motion.gravity ?? 1 } : {}),
  })
  group('chassis', flag.chassis)
  const shot = flag.shot
  group('shot', {
    ...shot,
    ...(shot.kind === 'beam' || shot.seek
      ? { speed: shot.speed ?? 1, range: shot.range ?? 1, cooldown: shot.cooldown ?? 1 }
      : {}),
  })
  group('sight', flag.sight)
  if (flag.use?.kind === 'door') group('use', flag.use)
  if (!flag.sticky) group('release', { height: warpHeight, grabs: 4, ...flag.release })
  fields.push(
    {
      key: 'duration',
      label: 'Time limit',
      unit: 's',
      initial: flag.duration,
      min: 0,
      max: 120,
      integer: false,
    },
    { key: 'charges', label: 'Shot limit', initial: flag.charges ?? 0, min: 0, max: 40, integer: true },
  )
  return fields
}

export function settingValue(patch: FlagSettings | undefined, field: FlagControl) {
  const group: Record<string, unknown> | undefined = field.group ? patch?.[field.group] : patch
  const value = group?.[field.key]
  return typeof value === 'number' || typeof value === 'boolean' ? value : field.initial
}

// Room listings contain only the changed fields. Show these for custom
// flags even before the player downloads or opens the owning package.
export function flagOverrides(patch: FlagSettings) {
  const changes: { label: string; unit?: string; value: Value }[] = []
  if (patch.enabled !== undefined) changes.push({ label: 'Spawn this flag', value: patch.enabled })
  if (patch.duration !== undefined) changes.push({ label: 'Time limit', unit: 's', value: patch.duration })
  if (patch.charges !== undefined) changes.push({ label: 'Shot limit', value: patch.charges })
  for (const group of Object.keys(labels) as Group[]) {
    const names: Record<string, Display> = labels[group]
    for (const [key, value] of Object.entries(patch[group] ?? {})) {
      if (!Object.hasOwn(names, key)) continue
      const [label, unit] = names[key]
      changes.push({ label, unit, value })
    }
  }
  return changes
}

export function editFlag(patch: FlagSettings | undefined, field: FlagControl, value: Value): FlagSettings {
  const next = { ...patch }
  const group = field.group ? { ...next[field.group] } : next
  if (value === field.initial) Reflect.deleteProperty(group, field.key)
  else Object.assign(group, { [field.key]: value })
  if (field.group) {
    if (Object.keys(group).length) Object.assign(next, { [field.group]: group })
    else delete next[field.group]
  }
  return next
}

export function roomFlags(flags: Catalog['flags'], settings: Rules['flagSettings']) {
  if (!settings) return flags
  const result = { ...flags }
  for (const [id, patch] of Object.entries(settings)) {
    if (!Object.hasOwn(flags, id)) throw Error('Unknown flag ' + id + '.')
    const flag = flags[id]
    const controls = flagControls(flag)
    const check = (group: string | undefined, key: string, value: Value) => {
      const control = controls.find((c) => c.group === group && c.key === key)
      if (!control || typeof value !== typeof control.initial)
        throw Error('Unknown setting for ' + flag.name + '.')
      if (
        typeof value === 'number' &&
        'min' in control &&
        (value < control.min || value > control.max || (control.integer && !Number.isInteger(value)))
      )
        throw Error(
          flag.name + ' · ' + control.label + ' must be between ' + control.min + ' and ' + control.max + '.',
        )
    }
    const next = { ...flag }
    for (const [key, change] of Object.entries(patch)) {
      if (typeof change === 'object') {
        for (const [field, value] of Object.entries(change)) check(key, field, value)
        Object.assign(next, { [key]: { ...flag[key as Group], ...change } })
      } else {
        check(undefined, key, change)
        if (key === 'duration') next.duration = Number(change)
        if (key === 'charges') next.charges = Number(change) || undefined
      }
    }
    const valid = flagSchema.safeParse(next)
    if (!valid.success) throw Error(flag.name + ' · ' + valid.error.issues[0].message)
    result[id] = valid.data
  }
  return result
}
