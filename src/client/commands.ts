import type * as THREE from 'three'
import {
  CommandAPI,
  CommandError,
  allowed,
  commandName,
  requireValue,
  syntax,
  wildcard,
  type CommandInfo,
  type Rank,
  type Result,
} from '../shared/commands.js'
import { blockTop, DEG, world } from '../shared/geometry.js'
import type { CommandIndex } from '../shared/types.js'
import { actions, allActions, changeBinding, labelKey } from './bindings.js'
import {
  defaultPrefs,
  preferenceRanges as sliders,
  preferenceChoices as choices,
  type Prefs,
} from './profile.js'
import type { Session } from './session.js'

export type CommandSurface = Pick<
  Session,
  | 'arena'
  | 'field'
  | 'watching'
  | 'ping'
  | 'commands'
  | 'teamChat'
  | 'to'
  | 'send'
  | 'log'
  | 'scroll'
  | 'update'
  | 'feed'
  | 'group'
  | 'change'
  | 'diagnostics'
> & {
  welcome: Pick<Session['welcome'], 'code'>
  engine: {
    prefs: Prefs
    counter: Pick<Session['engine']['counter'], 'fps' | 'p95' | 'peak'>
    pacing: Pick<Session['engine']['pacing'], 'hz' | 'divisor'>
    gpu: { name: string }
    canvas: { width: number; height: number; dataset: DOMStringMap }
  }
  timings?: Pick<NonNullable<Session['timings']>, 'history'>
  exportText?: (name: string, content: string) => string
}
type LocalAPI = CommandAPI<CommandSurface>
const switches = [
  'showRadar',
  'showConsole',
  'showFps',
  'showFrameTime',
  'muted',
  'reflections',
  'raymarchedFire',
  'bloom',
  'shafts',
  'lights',
  'ambient',
  'scores',
  'labels',
  'worldFlags',
  'radarFlags',
  'help',
  'slow',
  'chat',
  'reduced',
] as const
export const tunable = [...switches, ...Object.keys(sliders), ...Object.keys(choices)] as (keyof Prefs)[]
export function settingChoices(key: string): readonly string[] {
  const name = tunable.find((n) => n.toLowerCase() === key.toLowerCase())
  if (!name || Object.hasOwn(sliders, name)) return []
  return Object.hasOwn(choices, name) ? choices[name as keyof typeof choices] : ['on', 'off']
}
function setting(name: keyof Prefs, value: string) {
  if (Object.hasOwn(sliders, name)) {
    const [lo, hi] = sliders[name as keyof typeof sliders]
    const n = Number(value)
    if (name === 'radarSize') requireValue(Number.isInteger(n), 'Use a whole number for radar size.')
    requireValue(
      value && Number.isFinite(n) && n >= lo && n <= hi,
      'Use a value from ' + lo + ' to ' + hi + '.',
    )
    return n
  }
  if (Object.hasOwn(choices, name)) {
    const options: readonly string[] = choices[name as keyof typeof choices]
    requireValue(options.includes(value), 'Choose ' + options.join(', ') + '.')
    return name === 'frameCap' ? +value : value
  }
  if (/^(yes|true|1|on)$/i.test(value)) return true
  if (/^(no|false|0|off)$/i.test(value)) return false
  throw new CommandError('Use on or off.')
}
function keyCode(key: string): string {
  if (/^shift\+/i.test(key)) return 'Shift+' + keyCode(key.slice(6))
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase()
  if (/^\d$/.test(key)) return 'Digit' + key
  const simple = ['Up', 'Down', 'Left', 'Right'].find((k) => k.toLowerCase() === key.toLowerCase())
  if (simple) return 'Arrow' + simple
  if (/^[fF]\d+$/.test(key)) return key.toUpperCase()
  return key.slice(0, 1).toUpperCase() + key.slice(1)
}
function preferences(api: LocalAPI) {
  const list = (s: CommandSurface, key: string, changed = false) => {
    const prefs = s.engine.prefs
    const defaults = defaultPrefs(s.arena.catalog)
    const names = tunable.filter((n) => (!changed || prefs[n] !== defaults[n]) && wildcard(n, key || '*'))
    return names.length
      ? names.map((n) => n + ' = ' + prefs[n] + (changed ? ' · default ' + defaults[n] : ''))
      : 'No matching local settings.'
  }
  api.provide('different', ({ context, args }) => list(context, args[0], true))
  api.provide('dump', ({ context }) => list(context, '*'))
  api.provide('localSettings', ({ context: s, args, definition }) => {
    if (args.length <= 1) return list(s, args[0])
    const name = tunable.find((n) => n.toLowerCase() === args[0].toLowerCase())
    requireValue(name && args.length === 2, syntax(definition))
    const value = setting(name, args[1].toLowerCase())
    s.update({ [name]: value })
    return name + ' = ' + value
  })
  api.provide('debug', ({ context: s, args, definition }) => {
    const { pacing, counter, gpu, prefs, canvas } = s.engine
    const { fire, fireMarch, rayBudget, antialias, plumes } = canvas.dataset
    if (!args.length && !s.timings) s.commands.debug = prefs.showFps ? (prefs.showFrameTime ? 2 : 1) : 0
    if (args.length) {
      const n = Number(args[0])
      requireValue(args.length === 1 && Number.isInteger(n) && n >= 0 && n <= 4, syntax(definition))
      s.diagnostics(n)
      s.commands.debug = n
      s.update({ showFps: n > 0, showFrameTime: n >= 2 })
    }
    return [
      'Diagnostics ' +
        s.commands.debug +
        ' · ' +
        (pacing.hz ? pacing.hz + ' Hz callbacks' : 'calibrating') +
        ' · rendering 1 in ' +
        pacing.divisor +
        (prefs.frameCap ? ' · capped at ' + prefs.frameCap + ' FPS' : ''),
      counter.fps +
        ' fps · p95 ' +
        counter.p95.toFixed(2) +
        ' ms · peak ' +
        counter.peak.toFixed(2) +
        ' ms · ' +
        s.ping +
        ' ms ping',
      ...(s.timings ? [timingSummary(s.timings.history.summary(), s.commands.debug === 4)] : []),
      ...(s.commands.debug === 4
        ? [
            (canvas.dataset.renderer ?? 'WebGL 2') +
              ' · ' +
              canvas.width +
              '×' +
              canvas.height +
              ' · ' +
              (antialias ?? '') +
              ' · rays ' +
              (rayBudget ?? 'off'),
            fire === 'volume'
              ? 'Fire · ' +
                (plumes ?? 0) +
                ' active volumes · ' +
                (fireMarch ?? 'ready') +
                ' · raymarched at all ranges'
              : 'Fire · particles',
          ]
        : []),
      gpu.name,
    ]
  })
  api.provide('bindings', ({ context: s, args, definition }) => {
    const { bindings, keyEdges } = s.engine.prefs
    if (!args.length)
      return allActions.map(
        (id) =>
          id +
          ' · ' +
          bindings[id]
            .filter(Boolean)
            .map((k) => labelKey(k) + (keyEdges[k] ? ' (' + keyEdges[k] + ')' : ''))
            .join(', '),
      )
    const [key, mode, ...rest] = args,
      code = keyCode(key)
    const name = rest.join(' ').toLowerCase()
    const id = allActions.find((k) => k.toLowerCase() === name || actions[k][0].toLowerCase() === name)
    requireValue(id && ['down', 'up', 'both'].includes(mode), syntax(definition))
    const result = changeBinding(bindings, id, 0, code)
    requireValue(result.map, result.error ?? 'Invalid binding.')
    const edges = { ...keyEdges }
    delete edges[bindings[id][0]]
    if (mode === 'up' || mode === 'both') edges[code] = mode
    else delete edges[code]
    s.update({ bindings: result.map, keyEdges: edges })
    return id + ' · ' + labelKey(code) + ' · ' + mode
  })
}
function download(s: CommandSurface, name: string, extension: string, content: string) {
  const file = name
    .trim()
    .replace(/[^a-z0-9_. -]/gi, '_')
    .replace(/^\.+/, '')
    .slice(0, 96)
  requireValue(file, 'Choose a filename.')
  const filename = file.endsWith(extension) ? file : file + extension
  if (s.exportText) return s.exportText(filename, content)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  return 'Exported ' + a.download
}
export function geometryFor(map: Session['arena']['map']) {
  return map.blocks.map((b) => {
    const x = b.size[0] / 2,
      z = b.size[1] / 2
    const points = [
      [-x, -z],
      [-x, z],
      [x, z],
      [x, -z],
    ]
    const vertices = [false, true].flatMap((top) =>
      points.map(([u, v]) => {
        const p = world(u, v, b)
        return [p.x, top ? blockTop(b, v) : b.floor, p.z]
      }),
    )
    const triangles = [
      [0, 2, 1],
      [0, 3, 2],
      [4, 5, 6],
      [4, 6, 7],
    ]
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      triangles.push([i, j, j + 4], [i, j + 4, i + 4])
    }
    return { kind: b.kind, vertices, triangles }
  })
}
function files(api: LocalAPI) {
  api.provide('log', ({ context: s, args }) => {
    const options = args.filter((k) => k.startsWith('-'))
    requireValue(
      options.every((k) => k === '-s' || k === '-t'),
      'Use -s for plain text and -t for timestamps.',
    )
    const lines = s.feed.map((line) => {
      const time = options.includes('-t')
        ? new Date(performance.timeOrigin + line.time).toISOString() + ' '
        : ''
      const text = time + (line.prefix ? line.prefix + ' · ' : '') + line.text
      return options.includes('-s') ? text : text.replaceAll('\n', ' ')
    })
    return download(
      s,
      args.filter((k) => !k.startsWith('-')).join(' ') || 'Beezers-' + s.welcome.code,
      '.txt',
      lines.join('\n') + '\n',
    )
  })
  api.provide('world', ({ context: s, args, definition }) => {
    const flags = args.filter((k) => k.startsWith('-'))
    const name = args.filter((k) => !k.startsWith('-')).join(' ')
    requireValue(name && flags.every((k) => ['-m', '-g', '-o'].includes(k)), syntax(definition))
    const { map } = s.arena
    // The client layout is already flattened and has no hidden flag pool.
    if (flags.includes('-o')) {
      const output = ['# Beezers · ' + map.name + ' · collision geometry']
      let base = 1
      for (const mesh of geometryFor(map)) {
        output.push('o ' + mesh.kind + '-' + base)
        for (const p of mesh.vertices) output.push('v ' + p.join(' '))
        for (const t of mesh.triangles) output.push('f ' + t.map((i) => i + base).join(' '))
        base += mesh.vertices.length
      }
      return download(s, name, '.obj', output.join('\n') + '\n')
    }
    const data = flags.includes('-m') ? { ...map, meshes: geometryFor(map) } : map
    return download(s, name, '.json', JSON.stringify(data, null, 2))
  })
  api.provide('textures', ({ context: s }) => {
    const images = new Set<THREE.Texture>()
    s.field.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material
      if (!m) return
      for (const mat of Array.isArray(m) ? m : [m]) {
        for (const value of Object.values(mat))
          if (value?.isTexture && !value.isRenderTargetTexture) images.add(value)
        mat.needsUpdate = true
      }
    })
    for (const t of images) t.needsUpdate = true
    return 'Refreshed ' + images.size + ' scene textures.'
  })
}

function observe(api: LocalAPI) {
  api.provide('radar', ({ context: s }) => {
    requireValue(s.watching, 'Forced radar is available to observers only.')
    s.commands.forcedRadar = !s.commands.forcedRadar
    return s.commands.forcedRadar ? 'Observer radar on.' : 'Using your radar settings.'
  })
  api.provide('camera', ({ context: s, args, definition }) => {
    requireValue(s.watching, 'Roaming is available to observers only.')
    const field = s.field
    const current = field.roam ?? {
      ...field.camera.position.clone(),
      yaw: -field.camera.rotation.y,
      pitch: field.camera.rotation.x,
      zoom: field.camera.zoom,
    }
    if (!args.length || args[0] === 'send') {
      const row =
        'View · ' +
        [current.x, -current.z, current.y, current.yaw / DEG, current.pitch / DEG, current.zoom]
          .map((v) => v.toFixed(2))
          .join(' ')
      if (args[0] === 'send') s.send({ op: 'chat', text: row, team: false })
      return row
    }
    if (args[0] === 'reset') {
      field.roam = undefined
      return 'Following the selected driver.'
    }
    const values = args.map(Number)
    requireValue(
      values.every((v) => Number.isFinite(v) && Math.abs(v) <= 10000),
      syntax(definition),
    )
    if (values.length === 1) {
      const angle = values[0] * DEG,
        radius = Math.max(...s.arena.map.size) * 0.58
      field.roam = {
        x: Math.sin(angle) * radius,
        y: radius * 0.46,
        z: -Math.cos(angle) * radius,
        yaw: angle + Math.PI,
        pitch: -0.43,
        zoom: 1,
      }
    } else {
      requireValue(values.length >= 3 && values.length <= 6, syntax(definition))
      const [x, y, z, yaw = current.yaw / DEG, pitch = current.pitch / DEG, zoom = current.zoom] = values
      requireValue(zoom >= 0.1 && zoom <= 12 && Math.abs(pitch) <= 90, syntax(definition))
      field.roam = { x, y: z, z: -y, yaw: yaw * DEG, pitch: pitch * DEG, zoom }
    }
    return 'Observer camera moved.'
  })
}
function timingSummary(
  stats: ReturnType<import('./frame-rate.js').FrameHistory['summary']>,
  network: boolean,
) {
  if (!stats.peak) return 'Collecting frame times…'
  const gpu = stats.gpu ? 'GPU ' + stats.gpu.toFixed(1) + ' ms' : 'GPU timing unavailable'
  const late = stats.frames ? stats.misses + ' late out of ' + stats.frames : 'variable cadence'
  const correction = network
    ? ' · correction ' + (stats.correction * 100).toFixed(1) + ' cm / ' + stats.turn.toFixed(2) + '°'
    : ''
  return gpu + ' · ' + late + ' · max ' + stats.peak.toFixed(1) + ' ms' + correction
}
export class ClientCommands {
  private api: LocalAPI = new CommandAPI()
  private permitted: CommandInfo[] = []
  rank: Rank = 'player'
  readonly history: string[] = []
  readonly blocked = new Set<string>()
  private highlights: string[] = []
  forcedRadar = false
  debug = 0
  constructor(
    private readonly s: CommandSurface,
    index?: CommandIndex,
  ) {
    this.debug = s.engine.prefs.showFps ? (s.engine.prefs.showFrameTime ? 2 : 1) : 0
    if (index) this.load(index)
  }
  load(index: CommandIndex) {
    const api: LocalAPI = new CommandAPI()
    this.rank = index.level
    for (const setup of [preferences, files, observe]) setup(api)
    api.provide('localHelp', () => this.permitted.map((d) => syntax(d) + ' · ' + d.summary))
    api.provide('highlight', ({ args }) => {
      const pattern = args.join(' ')
      // Support the guide's (word|two words) syntax with the bounded
      // wildcard matcher. Never execute an arbitrary regular expression
      // on the render thread for every incoming message.
      const terms =
        pattern.includes('|') && pattern.startsWith('(') && pattern.endsWith(')')
          ? pattern.slice(1, -1)
          : pattern
      this.highlights = terms
        .split('|')
        .filter(Boolean)
        .map((term) => '*' + term + '*')
      return this.highlights.length ? 'Highlighting · ' + pattern : 'Highlight cleared.'
    })
    api.provide('localMute', ({ args, definition }) => {
      const name = args.join(' ').toLowerCase()
      requireValue(name, syntax(definition))
      if (definition.option === 'mute') {
        this.blocked.add(name)
        return 'Silenced · ' + name
      }
      this.blocked.delete(name)
      return 'Restored · ' + name
    })
    for (const spec of index.commands) {
      const options = index.completions?.[spec.name]
      const d =
        options && !spec.sensitive ? { ...spec, hints: options.values, switches: options.switches } : spec
      if (d.scope === 'local') {
        if (api.supports(d.handler)) api.register(d)
        else
          api.register(d, () => {
            throw new CommandError('This local command needs a newer client. Refresh the game to update.')
          })
      } else
        api.register(d, ({ context: s, command, raw }) => {
          s.send({
            op: 'command',
            line: '/' + command + (raw ? ' ' + raw : ''),
            team: s.teamChat,
            to: s.to || undefined,
          })
        })
    }
    this.api = api
    this.permitted = api.describe().filter((d) => allowed(this.rank, d.level))
  }
  lookup(line: string) {
    return this.api.find(commandName(line))
  }
  visible() {
    return this.permitted
  }
  matches(text: string) {
    return this.highlights.some((pattern) => wildcard(text, pattern))
  }
  print(lines: Result, error = false) {
    if (!lines) return
    const s = this.s
    for (const line of typeof lines === 'string' ? [lines] : lines)
      s.log(line, error ? '#ff9879' : '#b5e9ec', 'server')
    if (!s.engine.prefs.showConsole) s.update({ showConsole: true })
    s.group = 'all'
    s.scroll(Infinity)
    s.change()
  }
  run(line: string) {
    const d = this.lookup(line)
    if (d && !d.sensitive && this.history.at(-1) !== line) {
      this.history.push(line)
      if (this.history.length > 50) this.history.shift()
    }
    try {
      this.print(this.api.execute(line, this.s, this.rank))
    } catch (e) {
      this.print(e instanceof CommandError ? e.message : 'Unable to run that command.', true)
    }
  }
}
export function suggestions(entries: CommandInfo[], text: string) {
  const query = commandName(text)
  if (!query) return entries
  const matches: CommandInfo[] = []
  for (const item of entries) {
    if (item.name === query || item.aliases?.includes(query)) matches.unshift(item)
    else if (item.name.startsWith(query) || item.aliases?.some((name) => name.startsWith(query)))
      matches.push(item)
  }
  return matches
}
