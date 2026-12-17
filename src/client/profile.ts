import { starterModel } from '../shared/garage.js'
import { phoneApp, publicArena } from './transport.js'
import type { Pacing } from './frame-rate.js'
import { defaultBindings, parseBindings, type Bindings } from './bindings.js'
import type { Catalog, Mode } from '../shared/content.js'
import { botLevels, modeInfo, type HeadlightMode } from '../shared/types.js'

export const defaultRadarSize = 8
export const maxRadarSize = 30
export const defaultFrameCap = 60
export const frameCaps = [30, 60, 90, 120, 144, 165, 240, 0]
export const qualities = ['auto', 'low', 'medium', 'high', 'ultra'] as const
export const keysRevision = 4
export type Prefs = {
  name: string
  team: string
  model: string
  previewFlag: string
  attachments: boolean
  mode: Mode
  difficulty: keyof typeof botLevels
  map: string
  quality: (typeof qualities)[number]
  fullscreen: boolean
  frameCap: number
  tracing: 'auto' | 'on' | 'off'
  antialias: 'auto' | 'msaa' | 'fxaa' | 'off'
  clarity: number
  motionBlur: number
  raymarchedFire: boolean
  bloom: boolean
  shafts: boolean
  ambient: boolean
  lights: boolean
  exposure: number
  bindings: Bindings
  keyEdges: Record<string, 'up' | 'both'>
  response: 'smooth' | 'direct'
  steering: 'classic' | 'lock' | 'keys'
  headlights: HeadlightMode
  volume: number
  muted: boolean
  reflections: boolean

  reduced: boolean
  sensitivity: number
  touch: 'auto' | 'always' | 'never'
  chat: boolean
  radar: number
  radarSize: number
  showRadar: boolean
  showConsole: boolean
  showFps: boolean
  showFrameTime: boolean
  pacing: Pacing
  scores: boolean
  worldFlags: boolean
  radarFlags: boolean
  help: boolean
  labels: boolean
  opacity: number
  panelScale: number
  hudScale: number
  slow: boolean
}
export type Update = (p: Partial<Prefs>) => void
export const ordered = <T extends { order: number }>(defs: Record<string, T>) =>
  Object.values(defs).sort((a, b) => a.order - b.order)
const key = 'beezers.profile.v3'
const serialize = (p: Prefs) => JSON.stringify({ ...p, keysRevision })
export function defaultPrefs(catalog: Catalog): Prefs {
  const { defaults } = catalog
  const p: Prefs = {
    name: 'Maverick',
    team: defaults.teams[0],
    model: starterModel(catalog.models),
    previewFlag: '',
    attachments: true,
    map: defaults.map,
    mode: defaults.mode,
    difficulty: defaults.difficulty,
    quality: 'auto',
    fullscreen: true,
    frameCap: defaultFrameCap,
    tracing: 'auto',
    antialias: 'auto',
    clarity: 0.28,
    motionBlur: 0.1,
    raymarchedFire: true,
    bloom: true,
    shafts: true,
    ambient: true,
    lights: true,
    exposure: 1,
    bindings: defaultBindings(),
    keyEdges: {},
    response: 'direct',
    steering: 'classic',
    volume: 0.62,
    muted: false,
    reflections: true,

    reduced: globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    sensitivity: 1,
    touch: phoneApp() ? 'always' : 'auto',
    chat: true,
    headlights: 'auto',
    radar: 1,
    radarSize: defaultRadarSize,
    showRadar: true,
    showConsole: true,
    showFps: true,
    showFrameTime: false,
    pacing: 'auto',
    scores: true,
    worldFlags: true,
    radarFlags: true,
    help: true,
    labels: false,
    opacity: 0.47,
    panelScale: 1,
    hudScale: 1,
    slow: false,
  }
  return p
}
export function readPrefs(
  catalog: Catalog,
  storage?: Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'setItem'>>,
): Prefs {
  const p = defaultPrefs(catalog)
  const { defaults } = catalog
  try {
    const input = storage ?? localStorage
    const current = input.getItem(key)
    const existing = current ?? input.getItem('skytreads.profile.v3')
    const prior = existing ? null : input.getItem('skytreads.profile.v2')
    const earliest = existing || prior ? null : input.getItem('skytreads.profile.v1')
    const saved = JSON.parse(existing ?? prior ?? '{}') as Partial<Prefs> & { keysRevision?: number }
    const missingUse = saved.bindings && !Object.hasOwn(saved.bindings, 'use')
    if (prior) {
      // Old single-key toggles were easy to press while trying to drive.
      saved.worldFlags = true
      saved.radarFlags = true
      const b = parseBindings(saved.bindings)
      if (b.worldFlags[0] === 'KeyW' && !Object.values(b).some((keys) => keys.includes('Shift+KeyV')))
        b.worldFlags[0] = 'Shift+KeyV'
      saved.bindings = b
    }
    if (earliest) {
      const earlier = JSON.parse(earliest)
      for (const k of [
        'name',
        'team',
        'model',
        'map',
        'mode',
        'muted',
        'quality',
        'volume',
        'reduced',
        'touch',
        'chat',
      ] as const)
        if (earlier && Object.hasOwn(earlier, k)) Object.assign(saved, { [k]: earlier[k] })
    }
    for (const k of Object.keys(p) as (keyof Prefs)[])
      if (typeof saved[k] === typeof p[k]) Object.assign(p, { [k]: saved[k] })
    if (!Object.hasOwn(catalog.teams, p.team)) p.team = defaults.teams[0]
    if (!Object.hasOwn(catalog.models, p.model)) p.model = starterModel(catalog.models)
    if (!Object.hasOwn(catalog.flags, p.previewFlag) || !catalog.flags[p.previewFlag]?.appearance)
      p.previewFlag = ''
    if (!Object.hasOwn(catalog.maps, p.map)) p.map = defaults.map
    if (!Object.hasOwn(modeInfo, p.mode)) p.mode = defaults.mode
    if (!Object.hasOwn(botLevels, p.difficulty)) p.difficulty = defaults.difficulty
    if (!['auto', 'native', 'half'].includes(p.pacing)) p.pacing = 'auto'
    if (!qualities.includes(p.quality)) p.quality = 'auto'
    if (!frameCaps.includes(p.frameCap)) p.frameCap = defaultFrameCap
    if (!['auto', 'msaa', 'fxaa', 'off'].includes(p.antialias)) p.antialias = 'auto'
    if (!Number.isFinite(p.motionBlur) || p.motionBlur < 0 || p.motionBlur > 1) p.motionBlur = 0.1
    if (!(p.clarity >= 0 && p.clarity <= 1)) p.clarity = 0.28
    if (!['auto', 'on', 'off'].includes(p.tracing)) p.tracing = 'auto'
    if (!(p.exposure >= 0.7 && p.exposure <= 1.35)) p.exposure = 1
    if (!['auto', 'on', 'off'].includes(p.headlights)) p.headlights = 'auto'
    // Old default mute occupied Z. Preserve custom keys and release triggers.
    if (
      (saved.keysRevision ?? 0) < 4 &&
      saved.bindings &&
      !Object.hasOwn(saved.bindings, 'headlights') &&
      saved.bindings.mute?.[0] === 'KeyZ' &&
      !saved.bindings.mute[1] &&
      !saved.keyEdges?.KeyZ &&
      !saved.keyEdges?.['Shift+KeyZ'] &&
      !Object.values(saved.bindings).some((pair) => Array.isArray(pair) && pair.includes('Shift+KeyZ'))
    )
      saved.bindings.mute[0] = 'Shift+KeyZ'
    p.bindings = parseBindings(saved.bindings)
    // Only migrate the untouched legacy pair. Explicit key-up bindings
    // or a secondary key indicate a custom layout.
    if (
      !saved.keysRevision &&
      p.bindings.identify[0] === 'KeyE' &&
      !p.bindings.identify[1] &&
      p.bindings.flagHelp[0] === 'KeyD' &&
      !p.bindings.flagHelp[1] &&
      !saved.keyEdges?.KeyD &&
      !saved.keyEdges?.KeyE
    ) {
      p.bindings.identify[0] = 'KeyD'
      p.bindings.flagHelp[0] = 'KeyE'
    }
    // Change only the untouched defaults, on first load of an older
    // profile. A custom key or trigger edge takes priority over a new default.
    if ((saved.keysRevision ?? 0) < 2) {
      const b = p.bindings
      const free = (code: string) => !Object.values(b).some((pair) => pair.includes(code))
      const plain = (...keys: string[]) => keys.every((k) => !saved.keyEdges?.[k])
      if (b.radarFlags[0] === 'Shift+KeyH' && !b.radarFlags[1] && free('KeyH') && plain('Shift+KeyH', 'KeyH'))
        b.radarFlags[0] = 'KeyH'
      if (b.fire[0] === 'KeyF' && b.fire[1] === 'Enter' && plain('KeyF', 'Enter', 'KeyE')) {
        if (b.flagHelp[0] === 'KeyE' && !b.flagHelp[1] && free('Shift+KeyE') && plain('Shift+KeyE'))
          b.flagHelp[0] = 'Shift+KeyE'
        if (free('KeyE')) b.fire[1] = 'KeyE'
      }
    }
    // A newly added action must never steal a user's existing shortcut.
    // parseBindings already chose a free fallback for it in old profiles.
    if ((saved.keysRevision ?? 0) < 3 && missingUse) {
      const b = p.bindings
      const free = (code: string) =>
        !Object.values(b).some((pair) => pair.includes(code)) && !saved.keyEdges?.[code]
      if (b.radar[0] === 'KeyR' && !b.radar[1] && !saved.keyEdges?.KeyR && free('Shift+KeyR'))
        b.radar[0] = 'Shift+KeyR'
      if (b.identify[0] === 'KeyD' && !b.identify[1] && !saved.keyEdges?.KeyD && free('KeyR'))
        b.identify[0] = 'KeyR'
      if (free('KeyD')) b.use[0] = 'KeyD'
    }
    p.keyEdges = Object.fromEntries(
      Object.entries(saved.keyEdges ?? {}).filter(
        ([key, val]) =>
          (val === 'up' || val === 'both') && Object.values(p.bindings).some((pair) => pair.includes(key)),
      ),
    )
    if (p.response !== 'smooth') p.response = 'direct'
    if (!['classic', 'lock', 'keys'].includes(p.steering)) p.steering = 'classic'
    if (!['auto', 'always', 'never'].includes(p.touch)) p.touch = 'auto'
    if (p.radar < -2 || p.radar > 2) p.radar = 1
    if (p.opacity < 0.15 || p.opacity > 1) p.opacity = 0.47
    if (p.panelScale < 0.6 || p.panelScale > 1.35) p.panelScale = 1
    if (saved.radarSize === undefined) {
      // Preserve the apparent size from the old combined radar/console control.
      p.radarSize = Math.max(0, Math.round((14 + defaultRadarSize) * p.panelScale - 14))
    }
    if (!Number.isInteger(p.radarSize) || p.radarSize < 0 || p.radarSize > maxRadarSize)
      p.radarSize = defaultRadarSize
    if (p.hudScale < 0.75 || p.hudScale > 1.35) p.hudScale = 1
    if (p.sensitivity < 0.25 || p.sensitivity > 2) p.sensitivity = 1
    if (p.volume < 0 || p.volume > 1) p.volume = 0.62
    if (!p.name.trim() || p.name.length > 16 || /[\p{Cc}\p{Cf}]/u.test(p.name)) p.name = 'Maverick'
    // Copy validated preferences once. Leave the original available to older
    // installations and to browsers where writing preferences is blocked.
    if (current === null && (existing || prior || earliest)) input.setItem?.(key, serialize(p))
  } catch {
    /* Local preferences are optional. */
  }
  return p
}
export function save(p: Prefs) {
  try {
    localStorage.setItem(key, serialize(p))
  } catch {
    /* Private browsing may disable storage. */
  }
}
export function wantsTouch(p: Prefs) {
  return (
    p.touch === 'always' ||
    (p.touch === 'auto' && globalThis.window?.matchMedia?.('(pointer:coarse)').matches === true)
  )
}
export const silenced = (p: Pick<Prefs, 'muted' | 'volume'>) => p.muted || !(p.volume > 0)
export function toggleAudio(p: Pick<Prefs, 'muted' | 'volume'>) {
  return { muted: !silenced(p), volume: p.volume > 0 ? p.volume : 0.62 }
}
export function invite(code: string) {
  const url = new URL(
    (phoneApp() ? publicArena + '/' : '') ||
      document.documentElement.dataset.beezersLan ||
      document.querySelector<HTMLMetaElement>('meta[name="game-server"]')?.content ||
      location.pathname,
    phoneApp() ? publicArena : location.origin,
  )
  url.searchParams.set('room', code)
  return url.toString()
}
