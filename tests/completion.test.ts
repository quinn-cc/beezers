import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completionMenu, insertCompletion, type CompletionContext } from '../src/client/completion.js'
import { parseCommand, type CommandInfo } from '../src/shared/commands.js'
import { CommandPack } from '../src/server/commands/pack.js'
import { teamFlagCode } from '../src/shared/types.js'
import { catalog } from './fixture.js'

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
const commands = new CommandPack('content').definitions
const names = ['Rose Bell', 'Road "Runner"', 'Clay', 'Claymore', 'B\\C']
const context: CompletionContext = {
  drivers: names.map((name, i) => ({ name, bot: i === 2 })),
  observers: [{ name: 'Spectator' }],
  arena: { catalog, rules: { ...catalog.defaults, mode: 'capture' }, map: catalog.maps.windward },
  pickups: [{ id: 5 }, { id: 19 }],
}

const menu = (text: string, registry = commands, caret = text.length) =>
  completionMenu(text, caret, registry, context)
const labels = (text: string, registry = commands) =>
  menu(text, registry)?.choices.map((item) => item.label) ?? []
const replacements = (text: string, registry = commands) => {
  const m = menu(text, registry)
  return m?.choices.map((_, i) => insertCompletion(text, m, i).text) ?? []
}

test('Tab follows aliases and target positions without completing passwords or free text', () => {
  const custom = [
    command,
    { ...command, name: 'match', aliases: [], target: 1 },
    { ...command, name: 'secret', sensitive: true, aliases: [] },
  ]
  for (const line of [
    'hello',
    '//msg',
    '/msg Rose already typing',
    '/msg "Rose Bell" hello',
    '/match ro',
    '/secret R',
  ]) {
    assert.deepEqual(replacements(line, custom), [])
  }
  assert.deepEqual(replacements('/ms', custom), ['/message '])
  assert.deepEqual(
    replacements('/msg "ro', custom).map((text) => parseCommand(text).args[0]),
    names.slice(0, 2),
  )
  assert.deepEqual(labels('/match option Ro', custom), names.slice(0, 2))
  assert.deepEqual(labels('/lagstats Sp'), ['Spectator'])
  assert.equal(menu('/password R'), undefined)
  assert.equal(menu('/password R', commands, 3), undefined)
  assert.equal(menu('/kick "Claymore" some reason'), undefined)
  assert.equal(menu('/msg "Rose Bell" message'), undefined)
  assert.equal(
    menu(
      '/flag give',
      commands.filter((d) => d.level === 'player'),
    ),
    undefined,
  )
})
test('Tab after /flag give lists drivers without requiring a space, then quotes their callsign and offers codes', () => {
  const line = '/flag give'
  const m = menu(line)!
  assert.deepEqual(labels(line), names)
  assert.equal(m.advance, true)
  const start = insertCompletion(line, m)
  assert.equal(start.text, '/flag give ')
  const next = insertCompletion(start.text, start.menu, 1)
  assert.deepEqual(parseCommand(next.text).args, ['give', names[1]])
  assert.deepEqual(replacements('/flag give #2'), ['/flag give #2 '])
  assert.deepEqual(parseCommand(replacements('/flag give b')[0]).args, ['give', names[4]])
  assert.ok(labels(next.text).includes('GM'))
  assert.deepEqual(replacements(next.text + 'gm'), [next.text + 'GM '])
  const team = teamFlagCode(catalog, context.arena.rules.teams[0])
  assert.ok(labels(next.text).includes(team))
  assert.deepEqual(labels(next.text + team + ' '), ['force'])
  assert.deepEqual(labels('/flag reset #'), ['#5', '#19'])
  assert.deepEqual(labels('/flag reset unused'), ['noteam'])
  assert.deepEqual(labels('/flag reset all '), ['noteam'])
  assert.deepEqual(labels('/flag reset team '), [])
  assert.ok(labels('/flag').includes('reset'))
  assert.deepEqual(labels('/flag take ro'), names.slice(0, 2))
  assert.deepEqual(labels('/flag drop ro'), names.slice(0, 2))
})
test('first Tab extends the shared prefix, then selections replace only the active argument', () => {
  const line = '/flag give c'
  const start = insertCompletion(line, menu(line)!)
  assert.equal(start.text, '/flag give "Clay')
  const clay = insertCompletion(start.text, start.menu, 0)
  assert.equal(clay.text, '/flag give "Clay" ')
  const claymore = insertCompletion(clay.text, clay.menu, 1)
  assert.equal(claymore.text, '/flag give "Claymore" ')
  assert.equal(insertCompletion(claymore.text, claymore.menu, 0).text, clay.text)
  const edit = '/flag   give RO  GM'
  const item = insertCompletion(edit, menu(edit, commands, edit.indexOf('RO') + 2)!, 0)
  assert.equal(item.text, '/flag   give "Rose Bell"  GM')
  assert.equal(item.text.slice(item.caret), ' GM')
  const alias = { ...commands.find((d) => d.name === 'flag')!, name: 'standard', aliases: ['banner'] }
  assert.deepEqual(labels('/banner give', [alias]), names)
  assert.deepEqual(replacements('/standard gi', [alias]), ['/standard give '])
})
test('argument suggestions follow the room and local settings, and stop at unstructured text', () => {
  assert.deepEqual(labels('/poll kick'), ['Rose Bell', 'Road "Runner"', 'Claymore', 'B\\C', 'Spectator'])
  assert.deepEqual(labels('/poll vote '), ['yes', 'no'])
  assert.ok(
    !labels(
      '/poll ',
      commands.filter((d) => d.level === 'player'),
    ).includes('veto'),
  )
  assert.deepEqual(labels('/vote '), ['yes', 'no'])
  assert.deepEqual(labels('/record list '), ['-t', '-n', '--'])
  assert.ok(labels('/replay ').includes('pause'))
  assert.deepEqual(labels('/bind V '), ['down', 'up', 'both'])
  assert.deepEqual(labels('/bind V up rad'), ['radar', 'radarFlags'])
  assert.deepEqual(labels('/localset showRadar '), ['on', 'off'])
  assert.deepEqual(labels('/saveworld -m '), ['-g', '-o'])
  assert.deepEqual(labels('/savemsgs archive '), [])
  assert.deepEqual(labels('/countdown re'), ['resume'])
  const hints = commands.map((d) => ({ ...d, hints: d.name === 'replay' ? ['Round Two'] : ['_tankSpeed'] }))
  assert.deepEqual(labels('/set _tank', hints), ['_tankSpeed'])
  assert.deepEqual(labels('/set tank', hints), ['_tankSpeed'])
  assert.deepEqual(labels('/help /flagh'), ['flaghistory'])
  const variables = hints.map((d) => ({ ...d, switches: ['_jumping'] }))
  assert.deepEqual(labels('/poll set jumping ', variables), ['on', 'off'])
  assert.deepEqual(labels('/set _jumping ', variables), ['on', 'off'])
  assert.deepEqual(labels('/reset _jumping ', variables), [])
  assert.deepEqual(labels('/poll set ', hints), ['_tankSpeed'])
  assert.deepEqual(replacements('/replay load "ro', hints), ['/replay load "Round Two" '])
  assert.deepEqual(labels('/replay load #', hints), ['#1'])
})
