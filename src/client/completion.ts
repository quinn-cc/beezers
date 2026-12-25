import { commandWords, type CommandInfo } from '../shared/commands.js'
import { enabledFlags, teamFlagCode, type Arena } from '../shared/types.js'
import { allActions } from './bindings.js'
import { settingChoices, suggestions, tunable } from './commands.js'

export type CompletionContext = {
  drivers: readonly { name: string; bot?: boolean }[]
  observers: readonly { name: string }[]
  arena: Arena
  pickups: readonly { id: number }[]
}

function quoted(value: string) {
  return '"' + value.replace(/(["\\])/g, '\\$1') + '"'
}
export function quoteName(name: string) {
  return quoted(name) + ' '
}

type Choice = { label: string; value: string; description?: string; player?: boolean }
const words = (values: readonly string[]): Choice[] =>
  values.map((label) => ({ label, value: /[\s"\\]/.test(label) ? quoted(label) : label }))

// Match capabilities, not command names, so aliases and renamed commands
// from a host's command pack get the same arguments as the built-ins.
function argumentsFor(
  definition: CommandInfo,
  args: string[],
  prefix: string,
  commands: CommandInfo[],
  context: CompletionContext,
): Choice[] {
  const { handler, option, hints = [] } = definition
  const n = args.length
  const [op, key, flag] = args.map((v) => v.toLowerCase())
  const { drivers, observers, arena } = context
  const players = (kind: 'all' | 'drivers' | 'humans' = 'all') => {
    const list = kind === 'drivers' ? drivers : [...drivers, ...observers]
    return list.flatMap((p, i) => {
      if (kind === 'humans' && 'bot' in p && p.bot) return []
      const slot = '#' + i
      return prefix.startsWith('#') && handler !== 'localMute'
        ? [{ label: slot, description: p.name, value: slot, player: true }]
        : [{ label: p.name, value: quoted(p.name), player: true }]
    })
  }
  const help = () => words([...hints, ...commands.map((d) => d.name)])
  const settingValues = (name: string) =>
    definition.switches?.some((v) => v.toLowerCase().replace(/^_/, '') === name.replace(/^_/, ''))
      ? words(['on', 'off'])
      : []
  const vote = ['yes', 'no']
  if (handler === 'flags') {
    if (!n) return words(['show', 'up', 'reset', 'give', 'take', 'drop'])
    if (n === 1 && ['give', 'take', 'drop'].includes(op)) return players('drivers')
    if (op === 'reset' && n === 2 && ['unused', 'all', '*'].includes(key)) return words(['noteam'])
    const { rules, catalog, map } = arena
    const teams =
      rules.mode === 'capture' ? rules.teams : ['relay', 'crown'].includes(rules.mode) ? ['*'] : []
    const codes = teams.map((team) => teamFlagCode(catalog, team))
    if (op === 'give' && n === 3 && codes.some((c) => c.toLowerCase() === flag)) return words(['force'])
    if ((op === 'give' && n === 2) || (op === 'reset' && n === 1)) {
      if (prefix.startsWith('#')) return words(context.pickups.map((p) => '#' + p.id))
      const powers = enabledFlags(arena)
        .filter((f) => map.pickups.some((site) => !site.pool || site.pool.includes(f.id)))
        .map((f) => ({ label: f.code, value: f.code, description: f.name }))
        .sort((a, b) => a.label.localeCompare(b.label))
      return [...words(op === 'reset' ? ['all', 'unused', 'team'] : []), ...words(codes), ...powers]
    }
    return []
  }
  if (handler === 'ballot') {
    if (option === 'vote' && !n) return words(vote)
    if (option !== 'start') return []
    if (!n) {
      const options = ['status', 'kill', 'kick', 'ban', 'flagreset', 'set', 'vote']
      if (commands.some((d) => d.handler === 'ballot' && d.option === 'veto')) options.push('veto')
      return words(options)
    }
    if (n === 2 && op === 'set') return settingValues(key)
    if (n !== 1) return []
    if (op === 'vote') return words(vote)
    if (op === 'set') return words(hints)
    if (['kill', 'kick', 'ban'].includes(op)) return players(op === 'kill' ? 'drivers' : 'humans')
    return []
  }
  if (handler === 'tape') {
    if (!n)
      return words(
        option === 'record'
          ? ['start', 'stop', 'save', 'file', 'list', 'size', 'rate', 'stats']
          : ['list', 'load', 'play', 'loop', 'pause', 'skip', 'stats', 'stop'],
      )
    if (n === 1 && op === 'list') return words(['-t', '-n', '--'])
    if (n === 1 && op === 'load')
      return words(prefix.startsWith('#') ? hints.map((_, i) => '#' + (i + 1)) : hints)
    return []
  }
  if (handler === 'world' || handler === 'log') {
    const switches = handler === 'log' ? ['-s', '-t'] : ['-g', '-m', '-o']
    return args.every((arg) => switches.includes(arg)) ? words(switches.filter((s) => !args.includes(s))) : []
  }
  if (definition.target === n || (handler === 'stats' && !n)) {
    if (handler === 'localMute') return [...players('humans'), ...words(['*', '-'])]
    if (handler === 'speak' && option === 'direct')
      return [...players('humans'), ...words(['>team', '>all', '>admin'])]
    return players(['membership', 'sendPage', 'groups'].includes(handler) ? 'humans' : 'all')
  }
  if (n === 1) {
    if (handler === 'variables' && option === 'set') return settingValues(op)
    if (handler === 'ban') return words(['short', 'default', 'max', 'forever'])
    if (handler === 'membership') return words(hints)
    if (handler === 'sendPage') return help()
    if (handler === 'localSettings') return words(settingChoices(op))
    if (handler === 'bindings') return words(['down', 'up', 'both'])
  }
  if (handler === 'bindings' && n === 2 && ['down', 'up', 'both'].includes(key)) return words(allActions)
  if (n) return []
  switch (handler) {
    case 'manual':
    case 'list':
      return help()
    case 'master':
      return words(['list', 'flush', 'reload'])
    case 'clock':
      return option === 'start' ? words(['pause', 'resume', 'cancel']) : []
    case 'refresh':
      return words(['all', 'groups', 'bans', 'users', 'badwords', 'helpfiles'])
    case 'variables':
      return words(option === 'reset' ? ['*', ...hints] : hints)
    case 'debug':
    case 'serverDebug':
      return words(['0', '1', '2', '3', '4'])
    case 'camera':
      return words(['reset', 'send', 'degrees'])
    case 'different':
    case 'localSettings':
      return words(tunable)
    default:
      return words(hints)
  }
}

export type CompletionMenu = {
  from: number
  to: number
  choices: Choice[]
  shared: string
  advance: boolean
  command: boolean
}

function commonPrefix(choices: Choice[]) {
  let value = choices[0].value
  for (const choice of choices.slice(1)) {
    const other = choice.value.toLowerCase()
    while (value && !other.startsWith(value.toLowerCase())) value = value.slice(0, -1)
    if (!value) break
  }
  return value
}

// Keep only public choices and the replacement span in the menu. Never
// store the command line, password, message text or reason in Tab state.
export function completionMenu(
  text: string,
  caret: number,
  commands: CommandInfo[],
  context: CompletionContext,
): CompletionMenu | undefined {
  if (!/^ *\/(?!\/)/.test(text)) return
  const tokens = commandWords(text, true)
  const current = tokens.find((t) => t.start <= caret && t.end >= caret)
  const from = current?.start ?? caret,
    to = current?.end ?? caret
  const prior = tokens.filter((t) => t.end < caret)
  const prefix = commandWords(text.slice(from, caret), true)[0]?.value ?? ''
  const key = prefix.toLowerCase()
  const command = !prior.length
  const name = tokens[0].value.slice(1).toLowerCase()
  const definition = commands.find((d) => d.name === name || d.aliases?.includes(name))
  if (definition?.sensitive && tokens[0].end < text.length) return
  const args = prior.slice(1).map((t) => t.value)
  let choices: Choice[]
  if (command) {
    if (!prefix.startsWith('/')) return
    choices = suggestions(commands, prefix).map((d) => ({
      label: '/' + d.name,
      value: '/' + d.name,
      description: d.summary,
    }))
  } else {
    if (!definition || definition.sensitive) return
    choices = argumentsFor(definition, args, prefix, commands, context)
  }
  // A fully typed verb already identifies the next argument, even if
  // the user hasn't typed a space yet (for example, "/flag give<Tab>").
  if (
    definition &&
    !definition.sensitive &&
    key &&
    caret === text.length &&
    (command ||
      (!key.startsWith('#') &&
        choices.some((c) => c.value.toLowerCase() === text.slice(from, caret).toLowerCase())))
  ) {
    const next = argumentsFor(definition, command ? [] : [...args, prefix], '', commands, context)
    if (next.length)
      return { from: caret, to: caret, choices: unique(next), shared: '', advance: true, command: false }
  }
  if (!command) {
    const variable =
      definition?.handler === 'variables' ||
      (definition?.handler === 'ballot' && args[0]?.toLowerCase() === 'set')
    const match =
      definition?.handler === 'manual' || definition?.handler === 'list' ? key.replace(/^\//, '') : key
    choices = choices.filter((c) => {
      const label = c.label.toLowerCase()
      return label.startsWith(match) || (variable && label.startsWith('_' + match))
    })
  }
  choices = unique(choices)
  if (!choices.length) return
  const shared = commonPrefix(choices)
  const typed = text.slice(from, caret)
  return {
    from,
    to,
    choices,
    shared: shared.length > typed.length && shared !== '"' ? shared : typed,
    advance: false,
    command,
  }
}
function unique(choices: Choice[]) {
  return [...new Map(choices.map((c) => [c.value, c])).values()]
}

// With no selection, expand only the common prefix. A completed word
// reuses an existing separator and leaves later arguments untouched.
export function insertCompletion(text: string, menu: CompletionMenu, index = -1) {
  const before = text.slice(0, menu.from) + (menu.advance ? ' ' : '')
  const rest = text.slice(menu.to)
  const value = menu.choices[index]?.value ?? menu.shared
  const end = before.length + value.length
  const line = before + value + (index >= 0 && !rest ? ' ' : rest)
  return {
    text: line,
    caret: end + (index >= 0 ? 1 : 0),
    menu: { ...menu, from: before.length, to: end, advance: false },
  }
}
