import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TabCycle, completions } from '../src/client/completion.js'
import { parseCommand, type CommandInfo } from '../src/shared/commands.js'

const command: CommandInfo = {
  name: 'message',
  aliases: ['msg'],
  target: 0,
  summary: 'Send a note',
  handler: 'chat',
  scope: 'room',
  category: 'Talk',
  level: 'player',
}
const commands = [
  command,
  { ...command, name: 'match', aliases: [], target: 1 },
  { ...command, name: 'secret', sensitive: true, aliases: [] },
]
const names = ['Rose Bell', 'Road "Runner"', 'Clay']

test('Tab completes only registered commands and the first public player argument', () => {
  assert.deepEqual(completions('hello', commands, names), [])
  assert.deepEqual(completions('//msg', commands, names), [])
  assert.deepEqual(completions('/ms', commands, names), ['/message '])
  assert.deepEqual(
    completions('/msg "ro', commands, names).map((text) => parseCommand(text).args[0]),
    names.slice(0, 2),
  )
  assert.deepEqual(completions('/msg Rose already typing', commands, names), [])
  assert.deepEqual(completions('/msg "Rose Bell" hello', commands, names), [])
  assert.deepEqual(completions('/match ro', commands, names), [])
  assert.deepEqual(completions('/secret R', commands, names), [])
})
test('completion cycles both directions, resets on edits and honors the highlighted command', () => {
  const cycle = new TabCycle()
  assert.equal(cycle.next('/m', commands, names, false, 1), '/match ')
  assert.equal(cycle.next('/match ', commands, names, false), '/message ')
  assert.equal(cycle.next('/message ', commands, names, true), '/match ')
  assert.equal(cycle.next('/msg c', commands, names, false), '/message "Clay" ')
  assert.equal(cycle.next('/absent', commands, names, true), undefined)
  cycle.reset()
  assert.equal(cycle.next('/m', commands, names, true), '/match ')
})
