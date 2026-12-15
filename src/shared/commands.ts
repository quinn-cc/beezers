export const ranks = ['player', 'admin', 'owner'] as const
export type Rank = (typeof ranks)[number]
export const allowed = (rank: Rank, required: Rank) =>
  ranks.includes(required) && ranks.indexOf(rank) >= ranks.indexOf(required)
export type CommandInfo = {
  name: string
  aliases?: string[]
  summary: string
  usage?: string
  category: string
  target?: number
  sensitive?: boolean
  level: Rank
  scope: 'local' | 'room'
  handler: string
  option?: string
}
export type CommandLine = { command: string; raw: string; args: string[] }
export type Invocation<C> = CommandLine & { context: C; definition: CommandInfo }
export type Result = string | readonly string[] | void
export type Handler<C> = (invocation: Invocation<C>) => Result
export class CommandError extends Error {}
export function requireValue(test: unknown, hint: string): asserts test {
  if (!test) throw new CommandError(hint)
}
export const syntax = (d: CommandInfo) => '/' + d.name + (d.usage ? ' ' + d.usage : '')
export const commandName = (line: string) => line.trimStart().split(/\s+/, 1)[0]?.slice(1).toLowerCase() ?? ''

// Support quoted callsigns and embedded quotes without interpreting a
// command line as shell input or running any player-supplied code.
export function parseCommand(line: string): CommandLine {
  const trimmed = line.trim()
  requireValue(
    trimmed.startsWith('/') &&
      trimmed.length > 1 &&
      trimmed.length <= 500 &&
      !/[\p{Cc}\p{Cf}]/u.test(trimmed),
    'Use a slash, a command and optional arguments.',
  )
  const command = commandName(trimmed)
  const raw = trimmed.slice(command.length + 1).trimStart()
  let word = '',
    quoted = false,
    inWord = false
  const args: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '\\' && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
      word += raw[++i]
    } else if (c === '"') {
      quoted = !quoted
    } else if (!quoted && /\s/.test(c)) {
      if (inWord) args.push(word)
      word = ''
      inWord = false
      continue
    } else word += c
    inWord = true
  }
  requireValue(!quoted, 'Close the double quote around the name or argument.')
  if (inWord) args.push(word)
  return { command, args, raw }
}

export const validName = /^(?:\?|[a-z][a-z0-9_-]{0,30})$/

// The wire protocol, chat box and shortcut menu all call this registry.
// Modules bind functions to capabilities. A blueprint picks a public name,
// optional aliases, a capability and its parameters.
export class CommandAPI<C> {
  private entries = new Map<string, { definition: CommandInfo; run: Handler<C> }>()
  private providers = new Map<string, { run: Handler<C>; sensitive: boolean }>()
  supports(capability: string) {
    return this.providers.has(capability)
  }
  provide(capability: string, run: Handler<C>, options: { sensitive?: boolean } = {}) {
    if (this.providers.has(capability)) throw Error('Duplicate command capability ' + capability)
    this.providers.set(capability, { run, sensitive: !!options.sensitive })
  }
  register(definition: CommandInfo, handler?: Handler<C>) {
    if (!ranks.includes(definition.level)) throw Error('Invalid command level for ' + definition.name)
    const provider = this.providers.get(definition.handler)
    const fn = handler ?? provider?.run
    if (!fn) throw Error('Missing command capability ' + definition.handler)
    const names = [definition.name, ...(definition.aliases ?? [])]
    if (new Set(names).size !== names.length || names.some((n) => !validName.test(n) || this.entries.has(n)))
      throw Error('Invalid or duplicate command name for ' + definition.name)
    // Sensitive input stays private even when a pack gives the capability
    // another name or omits the optional presentation hint.
    const entry = {
      definition: provider?.sensitive ? { ...definition, sensitive: true } : definition,
      run: fn,
    }
    for (const n of names) this.entries.set(n, entry)
    return () => {
      for (const n of names) if (this.entries.get(n) === entry) this.entries.delete(n)
    }
  }
  find(name: string) {
    return this.entries.get(name.toLowerCase())?.definition
  }
  describe() {
    return [...new Set(this.entries.values())]
      .map((e) => e.definition)
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))
  }
  execute(line: string, context: C, rank: Rank = 'player'): Result {
    const invocation = parseCommand(line)
    const entry = this.entries.get(invocation.command)
    if (!entry) throw new CommandError('Unknown command. Open the command menu to see available actions.')
    if (!allowed(rank, entry.definition.level))
      throw new CommandError('Requires ' + entry.definition.level + ' access.')
    return entry.run({ ...invocation, context, definition: entry.definition })
  }
}
// Wildcards for command filters, using a bounded backtracking-free matcher.
// Any punctuation other than * and ? is literal.
export function wildcard(value: string, pattern: string) {
  const s = value.toLowerCase(),
    p = pattern.toLowerCase()
  let i = 0,
    j = 0,
    star = -1,
    pivot = 0
  while (i < s.length) {
    if (p[j] === '?' || p[j] === s[i]) {
      i++
      j++
    } else if (p[j] === '*') {
      star = j++
      pivot = i
    } else if (star >= 0) {
      j = star + 1
      i = ++pivot
    } else return false
  }
  while (p[j] === '*') j++
  return j === p.length
}
