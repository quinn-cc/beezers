import { commandName, type CommandInfo } from '../shared/commands.js'
import { suggestions } from './commands.js'

export function quoteName(name: string) {
  return '"' + name.replace(/(["\\])/g, '\\$1') + '" '
}

// Completion operates on the current registry and the public roster only.
// Keep command arguments (especially passwords) out of the cycling state.
export function completions(text: string, commands: CommandInfo[], names: string[]) {
  const line = text.trimStart()
  if (!line.startsWith('/') || line.startsWith('//')) return []
  const space = line.search(/\s/)
  const matches = suggestions(commands, line)
  if (space < 0) return matches.map((d) => '/' + d.name + ' ')
  const name = commandName(line)
  const definition = matches.find((d) => d.name === name || d.aliases?.includes(name))
  if (definition?.target !== 0 || definition.sensitive) return []
  const raw = line.slice(space).trimStart()
  // Do not rewrite a message or reason following a completed callsign.
  if (!/^(?:"(?:[^"\\]|\\.)*|[^"\s]*)$/.test(raw)) return []
  const start = raw
    .replace(/^"/, '')
    .replace(/\\(["\\])/g, '$1')
    .toLowerCase()
  return names
    .filter((n) => n.toLowerCase().startsWith(start))
    .map((n) => '/' + definition.name + ' ' + quoteName(n))
}

export class TabCycle {
  private options: string[] = []
  private index = -1
  reset() {
    this.options = []
    this.index = -1
  }
  next(text: string, commands: CommandInfo[], names: string[], backwards: boolean, highlighted = 0) {
    if (this.options.length > 1 && text === this.options[this.index]) {
      this.index = (this.index + (backwards ? -1 : 1) + this.options.length) % this.options.length
    } else {
      this.options = completions(text, commands, names)
      this.index = backwards ? this.options.length - 1 : Math.min(highlighted, this.options.length - 1)
    }
    return this.options[this.index]
  }
}
