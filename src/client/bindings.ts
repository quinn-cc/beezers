import { tr } from './i18n.js'

// One physical key can belong to only one action. Keep all display labels here so
// a saved change reaches both gameplay and the instructions in the interface.
export const actions = {
  forward: ['Forward', 'KeyI', 'ArrowUp'],
  left: ['Turn left', 'KeyJ', 'ArrowLeft'],
  reverse: ['Reverse', 'KeyK', 'ArrowDown'],
  right: ['Turn right', 'KeyL', 'ArrowRight'],
  fire: ['Fire', 'KeyF', 'KeyE'],
  jump: ['Jump', 'Space', 'Tab'],
  drop: ['Drop flag', 'KeyQ'],
  restart: ['Spawn / restart', 'KeyU'],
  use: ['Use flag / lock', 'KeyD'],
  identify: ['Identify', 'KeyR'],
  slow: ['Half speed', 'KeyA'],
  pass: ['Pass objective', 'KeyX'],
  refill: ['Refill in practice', 'KeyG'],
  roster: ['Scoreboard', 'KeyS'],
  console: ['Console', 'KeyC'],
  radar: ['Radar', 'Shift+KeyR'],
  labels: ['Player names', 'KeyY'],
  radarFlags: ['Loose flags on radar', 'KeyH'],
  worldFlags: ['World flags', 'Shift+KeyV'],
  flagHelp: ['Flag help', 'Shift+KeyE'],
  binoculars: ['Binoculars', 'KeyB'],
  near: ['Radar · near', 'Digit1'],
  mid: ['Radar · middle', 'Digit2'],
  far: ['Radar · far', 'Digit3'],
  closer: ['Radar zoom in', 'Digit4'],
  farther: ['Radar zoom out', 'Digit5'],
  zoomIn: ['Zoom in', 'F9'],
  zoomOut: ['Zoom out', 'F10'],
  zoomReset: ['Reset zoom', 'F11'],
  chat: ['Room chat', 'KeyN'],
  slash: ['Enter command', 'Slash'],
  commands: ['Command menu', 'KeyO'],
  teamchat: ['Team chat', 'KeyM'],
  private: ['Direct message', 'Period'],
  nemesis: ['Message nemesis', 'Comma'],
  upPage: ['Console page up', 'PageUp'],
  downPage: ['Console page down', 'PageDown'],
  bottom: ['Console end', 'End'],
  allLog: ['All messages', 'Shift+F1'],
  chatLog: ['Chat messages', 'Shift+F2'],
  hostLog: ['Server messages', 'Shift+F3'],
  gameLog: ['Match messages', 'Shift+F4'],
  previous: ['Previous driver', 'F6'],
  next: ['Next driver', 'F7'],
  headlights: ['Toggle headlights', 'KeyZ'],
  mute: ['Sound', 'Shift+KeyZ'],
  fullscreen: ['Full screen', 'F1'],
  snapshot: ['Save snapshot', 'F5'],
  menu: ['Match menu', 'KeyP', 'Pause'],
} as const
export type Action = keyof typeof actions
export type Slot = 0 | 1
export type Bindings = Record<Action, [string, string]>
export const allActions = Object.keys(actions) as Action[]
export const fixedKey = 'Escape'
export const headings: Partial<Record<Action, string>> = {
  forward: 'Driving and actions',
  roster: 'Instruments',
  near: 'Range and zoom',
  chat: 'Chat and console',
  previous: 'Other controls',
}
export function defaultBindings(): Bindings {
  return Object.fromEntries(allActions.map((id) => [id, [actions[id][1], actions[id][2] ?? '']])) as Bindings
}
const allowed =
  /^(?:Shift\+)?(?:Key[A-Z]|Digit\d|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1\d|2[0-4])|Numpad(?:\d|Enter|Add|Subtract|Multiply|Divide|Decimal|Equal)|Space|Tab|Enter|Comma|Period|Slash|Backslash|Backquote|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Pause|Home|End|PageUp|PageDown|Insert|Delete|Backspace|IntlBackslash|IntlRo|ShiftLeft|ShiftRight|ControlLeft|ControlRight)$/
export function parseBindings(raw: unknown) {
  const fallback = defaultBindings()
  if (!raw || typeof raw !== 'object') return fallback
  const used = new Set<string>()
  const out = defaultBindings()
  const migrate: Action[] = []
  for (const a of allActions) {
    if ((a === 'headlights' || a === 'use' || a === 'slash' || a === 'commands') && !Object.hasOwn(raw, a)) {
      migrate.push(a)
      continue
    }
    const pair = (raw as Record<string, unknown>)[a]
    if (!Array.isArray(pair) || pair.length !== 2 || !pair[0]) return fallback
    for (const code of pair) {
      if (typeof code !== 'string') return fallback
      if (!code) continue
      if (!allowed.test(code) || used.has(code)) return fallback
      used.add(code)
    }
    if (pair.includes('F12')) {
      const other = pair.find((key) => key && key !== 'F12')
      if (other) out[a] = [other, '']
      else migrate.push(a)
    } else out[a] = [pair[0], pair[1]]
  }
  // A profile saved before the command menu can already have O or /
  // assigned. Preserve those choices before selecting a free shortcut.
  for (const action of migrate) {
    const code = [
      out[action][0],
      'Shift+' + out[action][0],
      'Backquote',
      'Backslash',
      'F8',
      'Shift+F8',
      'F14',
      'F13',
    ].find((k) => !used.has(k))
    if (!code) return fallback
    out[action] = [code, '']
    used.add(code)
  }
  return out
}
export function actionFor(map: Bindings, code: string, shift = false): Action | undefined {
  if (code === fixedKey) return 'menu'
  if (!code) return
  if (shift) {
    const chord = 'Shift+' + code
    const found = allActions.find((id) => map[id].includes(chord))
    if (found) return found
  }
  return allActions.find((id) => map[id].includes(code))
}

const special: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Period: '.',
  Comma: ',',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Minus: '−',
  Equal: '=',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  ControlLeft: 'L Ctrl',
  ControlRight: 'R Ctrl',
  ShiftLeft: 'L Shift',
  ShiftRight: 'R Shift',
}
export function labelKey(code: string): string {
  if (code.startsWith('Shift+')) return 'Shift + ' + labelKey(code.slice(6))
  return special[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ')
}
export const keyName = (b: Bindings, a: Action) => labelKey(b[a][0])
export const driveKeys = (b: Bindings) =>
  (['forward', 'left', 'reverse', 'right'] as const).map((a) => keyName(b, a)).join(' ')
export function changeBinding(original: Bindings, id: Action, slot: Slot, code: string) {
  if (code === 'F12') return { error: tr('F12 is reserved for fast quit.') } as const
  if (code && !allowed.test(code))
    return { error: tr('Choose a letter, number, arrow or another game key.') } as const
  const map = structuredClone(original)
  const previous = map[id][slot]
  if (previous === code) return { map, note: tr('No change.') } as const
  const prior = code ? actionFor(original, code) : undefined
  if (!code && !map[id][slot === 0 ? 1 : 0])
    return { error: tr('Keep one key assigned to this action.') } as const
  if (prior) {
    const other = map[prior].indexOf(code)
    if (!previous && prior !== id && !map[prior][1 - other])
      return {
        error: tr('{key} controls {action}. Select your primary key to swap them.', {
          key: labelKey(code),
          action: tr(actions[prior][0]),
        }),
      } as const
    map[prior][other] = previous
  }
  map[id][slot] = code
  for (const a of allActions) if (!map[a][0]) map[a].reverse()
  const note =
    prior && prior !== id
      ? tr('Swapped with {action}.', { action: tr(actions[prior][0]) })
      : code
        ? tr('{action} set to {key}.', { action: tr(actions[id][0]), key: labelKey(code) })
        : tr('Alternate removed.')
  return { map, note } as const
}
