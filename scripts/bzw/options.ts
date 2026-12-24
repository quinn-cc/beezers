import { MAX_PLAYERS, worldFields, type Catalog, type Rules } from '../../src/shared/content.js'
import type { WorldPreset } from '../../src/shared/installed-worlds.js'
import { all, fail, first, numbers, type Node } from './format.js'

export type Warn = (source: Node, message: string) => void
export const teamCodes = ['', 'R', 'G', 'B', 'P']
export type Placement = {
  position: [number, number, number]
  size: [number, number, number]
  rotation: number
}
export type Zone = Placement & { node: Node }
export type FlagSite = { pool: string[]; zone?: Zone }

const settings = new Map<string, keyof typeof worldFields>([
  ['_gravity', 'gravity'],
  ['_tankSpeed', 'speed'],
  ['_tankAngVel', 'turn'],
  ['_jumpVelocity', 'jump'],
  ['_shotSpeed', 'shotSpeed'],
  ['_shotRadius', 'shotRadius'],
  ['_shotRange', 'shotRange'],
  ['_reloadTime', 'reload'],
  ['_maxShots', 'slots'],
  ['_shotsKeepVerticalVelocity', 'inheritVertical'],
])

// Parse only gameplay fields. Server administration, file and executable
// directives are never run, followed or copied into a client build.
export function worldOptions(root: Node, catalog: Catalog, warn: Warn) {
  const world = first(root, 'world')
  const radius = world && first(world, 'size')
  let size = radius ? numbers(radius, 1)[0] * 2 : 800
  const flags = Object.values(catalog.flags)
  const required: string[] = []
  const excluded = new Set<string>()
  const changes: NonNullable<Rules['flagSettings']> = {}
  const physics: NonNullable<Rules['world']> = { slots: 1 }
  const preset: WorldPreset = {
    mode: 'solo',
    goal: 0,
    minutes: 0,
    jump: false,
    ricochet: false,
    flags: 'none',
    capacity: MAX_PLAYERS,
    friendlyFire: true,
    world: physics,
  }
  let explicitMode = false,
    random = 0,
    onBuildings = false
  let seats: (number | undefined)[] = []
  const ids = (n: Node, code: string) => {
    const key = code.toUpperCase()
    if (key === 'TEAM' || /^[RGBP]\*$/.test(key)) {
      warn(n, 'Capture uses one team flag per active base. Additional team flag settings cannot be applied.')
      return []
    }
    const group = key === 'GOOD' || key === 'BAD'
    const found = flags.filter((f) => (group ? !!f.sticky === (key === 'BAD') : f.code === key))
    if (!found.length) warn(n, 'No installed flag matches ' + code + '.')
    return found.map((f) => f.id)
  }
  const amount = (n: Node, value: string) => {
    const count = Number(value)
    if (!Number.isSafeInteger(count) || count < 0) fail(n, 'expected a nonnegative count')
    return count
  }
  function add(n: Node, option: keyof typeof worldFields, raw: string) {
    const value =
      option === 'inheritVertical'
        ? /^(true|on|1)$/i.test(raw)
          ? true
          : /^(false|off|0)$/i.test(raw)
            ? false
            : raw
        : option === 'gravity'
          ? Math.abs(Number(raw))
          : Number(raw)
    const parsed = worldFields[option].safeParse(value)
    if (parsed.success) Object.assign(physics, { [option]: parsed.data })
    else warn(n, 'Unsupported value for ' + option + '. Keeping the game default.')
  }
  for (const options of all(root, 'options'))
    for (const line of options.children) {
      const tokens = [line.tag, ...line.args]
      let i = 0
      const next = (): string => tokens[i++] ?? fail(line, 'missing option argument')
      while (i < tokens.length) {
        const key = next().toLowerCase()
        switch (key) {
          case '-c':
          case '-cr':
            preset.mode = 'capture'
            explicitMode = true
            break
          case '-offa':
            preset.mode = 'solo'
            explicitMode = true
            break
          case '-rabbit':
            preset.mode = 'crown'
            explicitMode = true
            if (/^(score|killer|random)$/i.test(tokens[i] ?? '')) next()
            warn(line, 'Approximated Rabbit Chase with Crown.')
            break
          case '-j':
            preset.jump = true
            break
          case '+r':
            preset.ricochet = true
            break
          case '-noteamkills':
            preset.friendlyFire = false
            break
          case '-fb':
            onBuildings = true
            break
          case '-ms':
            add(line, 'slots', next())
            break
          case '-a':
            add(line, 'acceleration', next())
            add(line, 'turnAcceleration', next())
            break
          case '-set': {
            const name = next(),
              value = next()
            const setting = settings.get(name)
            if (name === '_worldSize') size = Number(value)
            else if (setting) add(line, setting, value)
            else warn(line, 'No Beezers setting for ' + name + '.')
            break
          }
          case '-mp': {
            const value = next()
            if (value.includes(',')) {
              seats = value.split(',').map((v) => (v === '' ? undefined : amount(line, v)))
              if (seats.length > 6) fail(line, 'invalid team seat list')
            } else {
              const limit = amount(line, value)
              preset.capacity = Math.max(2, Math.min(MAX_PLAYERS, limit))
              if (preset.capacity !== limit)
                warn(line, 'Adjusted the player limit to ' + preset.capacity + '.')
            }
            break
          }
          case '-time': {
            const seconds = Number(next())
            if (Number.isFinite(seconds) && seconds >= 0) {
              preset.minutes = Math.min(30, Math.ceil(seconds / 60))
              if (preset.minutes * 60 !== seconds)
                warn(line, 'Adjusted the time limit to ' + preset.minutes + ' minutes.')
            } else warn(line, 'No wall clock end time is available.')
            break
          }
          case '-mps':
          case '-mts': {
            const goal = amount(line, next())
            preset.goal = Math.min(200, goal)
            if (goal !== preset.goal) warn(line, 'Adjusted the score limit to 200.')
            break
          }
          case '+s':
          case '-s':
            random = amount(line, next())
            if (key === '-s' && random)
              warn(line, 'Variable super flag count uses its upper bound of ' + random + '.')
            break
          case '+f':
          case '-f': {
            const flag = next().match(/^([A-Za-z*]+)(?:\{(\d+)\})?$/)
            if (!flag) fail(line, 'invalid flag specification')
            const count = amount(line, flag[2] ?? '1')
            for (const id of ids(line, flag[1])) {
              if (key === '-f') excluded.add(id)
              else {
                if (required.length + count > 256) fail(line, 'more than 256 required pickups')
                for (let j = 0; j < count; j++) required.push(id)
              }
            }
            break
          }
          case '-sl': {
            const code = next(),
              charges = amount(line, next())
            if (charges < 1 || charges > 40) warn(line, 'Charge limit for ' + code + ' must be 1 to 40.')
            else for (const id of ids(line, code)) changes[id] = { ...changes[id], charges }
            break
          }
          default:
            warn(line, 'Ignored unsupported option ' + key + '.')
            while (i < tokens.length && !/^[+-][A-Za-z]/.test(tokens[i])) i++
        }
      }
    }
  if (!Number.isFinite(size) || size < 50 || size > 1000) fail(world ?? root, 'world span must be 50 to 1000')
  if (Object.keys(changes).length) preset.flagSettings = changes
  const teams = [1, 2, 3, 4].filter((i) => seats[i] !== 0)
  function configureTeams(bases: number[]) {
    if (!explicitMode && bases.length >= 2) {
      preset.mode = 'capture'
      warn(root, 'Inferred Capture from the authored bases.')
    } else if (!explicitMode && teams.length >= 2 && seats.length) preset.mode = 'skirmish'
    if (preset.mode === 'capture' && bases.length < 2)
      fail(root, 'Capture needs at least two distinct team bases')
    const active = bases.length >= 2 ? bases : teams
    if (preset.mode !== 'solo' && active.length < 2) fail(root, 'team mode needs at least two teams')
    preset.rogues = preset.mode === 'solo' || (seats.length > 0 && seats[0] !== 0)
    const counts = active.map((i) => seats[i])
    const limit = counts[0]
    if (preset.mode !== 'solo' && limit && counts.every((n) => n === limit)) {
      preset.maxPerTeam = Math.min(limit, MAX_PLAYERS)
      if (!preset.rogues) preset.capacity = Math.min(preset.capacity, limit * active.length)
    } else if (preset.mode !== 'solo' && counts.some((n) => n !== undefined)) {
      warn(root, 'Unequal team limits cannot be enforced independently.')
    }
    if (preset.mode === 'solo' && seats[0]) preset.capacity = Math.min(preset.capacity, seats[0])
    if (preset.mode !== 'solo' && preset.capacity < active.length)
      fail(root, 'too few seats for the selected teams')
  }
  function flagSites(zones: Zone[]) {
    const sites: FlagSite[] = []
    const allowed = new Map<string, Zone[]>()
    for (const zone of zones) {
      for (const n of all(zone.node, 'flag'))
        for (const code of n.args)
          for (const id of ids(n, code)) {
            let list = allowed.get(id)
            if (!list) allowed.set(id, (list = []))
            list.push(zone)
          }
      for (const n of all(zone.node, 'zoneflag')) {
        const count = amount(n, n.args[1] ?? '1')
        const pool = ids(n, n.args[0] ?? fail(n, 'missing zone flag'))
        if (sites.length + count > 256) fail(n, 'more than 256 zone pickups')
        if (pool.length) for (let j = 0; j < count; j++) sites.push({ pool, zone })
      }
    }
    if (sites.length + required.length + random > 256) fail(root, 'more than 256 pickups')
    for (const id of required) {
      const options = allowed.get(id)
      sites.push({ pool: [id], zone: options?.[sites.length % options.length] })
    }
    const pool = flags.filter((f) => !excluded.has(f.id)).map((f) => f.id)
    if (random && !pool.length) fail(root, 'no flags left for random placement')
    if (random && pool.some((id) => allowed.has(id)))
      warn(root, 'Flag-specific zones only constrain named pickups.')
    for (let i = 0; i < random; i++) sites.push({ pool })
    preset.flags = !sites.length
      ? 'none'
      : sites.some((site) => site.pool.some((id) => catalog.flags[id].sticky))
        ? 'all'
        : 'boosts'
    return sites
  }
  return { size, preset, teams, configureTeams, flagSites, onBuildings }
}
