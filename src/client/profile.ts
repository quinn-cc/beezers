import { starterModel } from '../shared/garage.js'
import { phoneApp, publicArena } from './transport.js'
import type { Pacing } from './frame-rate.js'
import { defaultBindings, parseBindings, type Bindings } from './bindings.js'
import { languages, type LanguageChoice } from './languages.js'
import type { Catalog, Mode } from '../shared/content.js'
import { botLevels, modeInfo, type HeadlightMode } from '../shared/types.js'

export const defaultRadarSize = 8
export const maxRadarSize = 30
export const defaultFrameCap = 60
export const defaultVolume = 0.62
export const frameCaps = [30, 60, 90, 120, 144, 165, 240, 0]
export const qualities = ['auto', 'low', 'medium', 'high', 'ultra'] as const
export const qualityChoices = qualities.map((id) => [id, id[0].toUpperCase() + id.slice(1)] as const)
export type Prefs = {
  language: LanguageChoice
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
export function defaultPrefs(catalog: Catalog): Prefs {
  const { defaults } = catalog
  const p: Prefs = {
    language: 'auto',
    name: 'Maverick',
    team: defaults.teams[0],
    model: starterModel(catalog.models),
    previewFlag: '',
    attachments: true,
    map: defaults.map,
    mode: defaults.mode,
    difficulty: defaults.difficulty,
    // The Vulkan renderer supplies a small window shim for the shared art code.
    quality: globalThis.window === globalThis && !phoneApp() ? 'low' : 'auto',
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
    volume: defaultVolume,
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
// Both clients and server switches validate the same set of fields. Only
// storage and the outer JSON format belong to the individual platforms.
export function validatePrefs(catalog: Catalog, input: unknown): Prefs {
  const defaults = defaultPrefs(catalog)
  if (!input || typeof input !== 'object' || Array.isArray(input)) return defaults
  const saved = input as Partial<Prefs>
  const p = { ...defaults }
  for (const k of Object.keys(defaults) as (keyof Prefs)[]) {
    const value = saved[k]
    if (typeof value !== 'object' && typeof value === typeof defaults[k]) Object.assign(p, { [k]: value })
  }

  if (!Object.hasOwn(catalog.teams, p.team)) p.team = defaults.team
  if (!Object.hasOwn(catalog.models, p.model)) p.model = defaults.model
  if (!Object.hasOwn(catalog.flags, p.previewFlag) || !catalog.flags[p.previewFlag]?.appearance)
    p.previewFlag = defaults.previewFlag
  if (!Object.hasOwn(catalog.maps, p.map)) p.map = defaults.map
  if (!Object.hasOwn(modeInfo, p.mode)) p.mode = defaults.mode
  if (!Object.hasOwn(botLevels, p.difficulty)) p.difficulty = defaults.difficulty
  for (const key of Object.keys(preferenceChoices) as (keyof typeof preferenceChoices)[]) {
    const values: readonly string[] = preferenceChoices[key]
    if (!values.includes(String(p[key]))) Object.assign(p, { [key]: defaults[key] })
  }
  if (!p.name.trim() || p.name.length > 16 || /[\p{Cc}\p{Cf}]/u.test(p.name)) p.name = defaults.name

  for (const key of Object.keys(preferenceRanges) as (keyof typeof preferenceRanges)[]) {
    const [min, max] = preferenceRanges[key]
    if (!(p[key] >= min && p[key] <= max)) p[key] = defaults[key]
  }
  if (!Number.isInteger(p.radarSize)) p.radarSize = defaults.radarSize
  p.bindings = parseBindings(saved.bindings)
  const assigned = new Set(Object.values(p.bindings).flat().filter(Boolean))
  p.keyEdges = Object.fromEntries(
    Object.entries(saved.keyEdges ?? {}).filter(
      ([code, val]) => assigned.has(code) && (val === 'up' || val === 'both'),
    ),
  )
  return p
}

export const preferenceChoices = {
  language: ['auto', ...languages],
  quality: qualities,
  frameCap: frameCaps.map(String),
  pacing: ['auto', 'native', 'half'],
  tracing: ['auto', 'on', 'off'],
  antialias: ['auto', 'msaa', 'fxaa', 'off'],
  response: ['smooth', 'direct'],
  steering: ['classic', 'keys', 'lock'],
  headlights: ['auto', 'on', 'off'],
  touch: ['auto', 'always', 'never'],
} as const

export const preferenceRanges = {
  motionBlur: [0, 1],
  clarity: [0, 1],
  exposure: [0.7, 1.35],
  radar: [-2, 2],
  radarSize: [0, maxRadarSize],
  opacity: [0.15, 1],
  panelScale: [0.6, 1.35],
  hudScale: [0.75, 1.35],
  sensitivity: [0.25, 2],
  volume: [0, 1],
} as const

export function decodePrefs(catalog: Catalog, json: string) {
  try {
    return validatePrefs(catalog, JSON.parse(json))
  } catch {
    return defaultPrefs(catalog)
  }
}

// Read once before the host responds. The language is independent of the
// catalog, so a connection failure can be displayed in the player's language.
export function storedProfile(storage?: Pick<Storage, 'getItem'>) {
  try {
    const data: unknown = JSON.parse((storage ?? localStorage).getItem(key) ?? '{}')
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* Storage may be blocked or the profile may be damaged. */
  }
  return {}
}

export function storedLanguage(profile: object): LanguageChoice {
  const choice = 'language' in profile ? profile.language : undefined
  return preferenceChoices.language.find((code) => code === choice) ?? 'auto'
}

export function readPrefs(catalog: Catalog, storage?: Pick<Storage, 'getItem'>) {
  return validatePrefs(catalog, storedProfile(storage))
}
export function save(p: Prefs, storage?: Pick<Storage, 'setItem'>) {
  try {
    ;(storage ?? localStorage).setItem(key, JSON.stringify(p))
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
  return { muted: !silenced(p), volume: p.volume > 0 ? p.volume : defaultVolume }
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
