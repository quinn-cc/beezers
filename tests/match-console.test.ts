import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MatchConsole } from '../src/client/match-console.js'
import { defaultPrefs } from '../src/client/profile.js'
import { game } from './fixture.js'

function setup() {
  const { g, a, b } = game()
  const messages: unknown[] = []
  const effects: string[] = []
  class Console extends MatchConsole {
    readonly arena = g
    readonly welcome = { id: a.id }
    readonly frame = g.frame
    readonly field = {
      event: (e: { kind: string }) => {
        effects.push(e.kind)
      },
    }
    readonly commands = {
      blocked: new Set<string>(),
      matches: (line: string) => line.includes('highlight'),
      print: (lines: unknown) => {
        messages.push(lines)
      },
    }
    readonly engine = { prefs: defaultPrefs(g.catalog) }
    watching = false
    zoom = 1
  }
  const view = new Console(g.frame.round)
  const chat = { op: 'chat' as const, id: b.id, name: b.name, text: 'Hello', team: false }
  return { g, a, b, view, chat, messages, effects }
}

test('chat, actions and direct message receipts have one format and cue on both ports', () => {
  const { view, chat, a, b } = setup()
  assert.equal(view.message(chat), 'chat')
  assert.equal(view.feed.at(-1)?.prefix, b.name)
  assert.equal(view.message({ ...chat, team: true, action: true }), 'teamchat')
  assert.equal(view.feed.at(-1)?.text, '* [Team] Brook Hello')
  assert.equal(view.feed.at(-1)?.prefix, undefined)
  assert.equal(view.message({ ...chat, to: a.id }), 'privatechat')
  assert.equal(view.feed.at(-1)?.prefix, 'From Brook')
  assert.equal(view.lastTo, '')
  view.to = b.id
  assert.equal(view.lastTo, '')
  assert.equal(view.message({ ...chat, id: a.id, name: a.name, to: b.id }), undefined)
  assert.equal(view.feed.at(-1)?.prefix, 'To Brook')
  assert.equal(view.lastTo, b.id)
  view.message({ ...chat, id: a.id, name: a.name, to: 'departed' })
  assert.equal(view.feed.at(-1)?.prefix, 'To player')
  view.message({ ...chat, to: a.id })
  assert.equal(view.lastTo, 'departed')
})

test('blocked and muted messages are silent, server notices stay visible, and history is bounded', () => {
  const { view, chat, messages } = setup()
  view.commands.blocked.add('brook')
  assert.equal(view.message(chat), undefined)
  view.message({ op: 'notice', sender: 'BROOK', lines: ['no'] })
  view.commands.blocked.clear()
  view.engine.prefs.chat = false
  assert.equal(view.message(chat), undefined)
  view.message({ op: 'notice', sender: 'Brook', lines: ['no'] })
  view.message({ op: 'notice', lines: ['Round starts'] })
  assert.deepEqual(messages, [['Round starts']])
  assert.equal(view.feed.length, 0)
  assert.equal(view.chat.length, 0)
  view.engine.prefs.chat = true
  for (let i = 0; i < 370; i++) view.message({ ...chat, text: String(i) })
  assert.equal(view.chat.length, 60)
  assert.ok(view.feed.length <= 300)
  assert.equal(view.feed.at(-1)?.text, '369')
  view.log('highlight')
  assert.equal(view.feed.at(-1)?.color, '#ffe06b')
})

test('reported pickups survive effect culling, player notices expire, and a new round resets both ports', () => {
  const { view, g, a, b, effects } = setup()
  const where = { x: 0, y: 0, z: 0, who: a.id }
  view.present({ ...where, who: b.id, x: 400, kind: 'grab', info: 'wings' }, g.frame, a, 100)
  assert.deepEqual(effects, [])
  view.acceptReports(g.frame.round, [{ text: 'Brook grabbed Wings flag', team: b.team }])
  assert.equal(view.feed.at(-1)?.text, 'Brook grabbed Wings flag')
  view.present({ ...where, kind: 'drop' }, g.frame, a, 100)
  assert.equal(view.notice?.text, 'Flag dropped')
  assert.equal(view.notice?.time, 1350)
  assert.equal(view.feed.length, 1)
  view.present({ ...where, kind: 'door', info: 'blocked' }, g.frame, a, 200)
  assert.equal(view.feed.at(-1)?.text, 'Portal blocked')
  view.present({ ...where, kind: 'blast', other: b.id }, g.frame, a, 300)
  assert.equal(view.nemesis, b.id)
  assert.match(view.lastKnockout, /Brook/)
  view.zoom = 2
  assert.ok(view.acceptReports(g.frame.round + 1, undefined))
  assert.equal(view.zoom, 1)
  assert.equal(view.lastKnockout, '')
  assert.equal(view.notice, undefined)
  assert.equal(view.feed.at(-1)?.group, 'server')
})

test('opposing flag grabs and transfers warn for three seconds independently of other notices', () => {
  const { view, g, a, b } = setup()
  const flag = g.frame.banners.find((banner) => banner.team === a.team)!
  g.goals.assign(flag, a)
  assert.equal(view.present(g.frame.events.at(-1)!, g.frame, a, 50)?.cue, 'take')
  assert.equal(view.flagAlertUntil, 0)
  assert.ok(g.goals.transfer(a, b))
  const theft = g.frame.events.at(-1)!
  assert.equal(view.present(theft, g.frame, a, 100)?.cue, 'alert')
  assert.equal(view.flagAlertUntil, 3100)
  view.present({ ...theft, kind: 'drop', who: a.id }, g.frame, a, 150)
  assert.equal(view.notice?.text, 'Flag dropped')
  assert.equal(view.flagAlertUntil, 3100)
  g.goals.assign(flag, b)
  const far = { ...g.frame.events.at(-1)!, x: 450 }
  assert.equal(view.present(far, g.frame, a, 1700)?.cue, 'alert')
  assert.equal(view.flagAlertUntil, 4700)
  view.acceptReports(g.frame.round + 1, undefined)
  assert.equal(view.flagAlertUntil, 0)
})

test('friendly recoveries, unrelated flags and observers do not trigger a home flag alert', () => {
  const { view, g, a, b } = setup()
  const friend = { ...a, id: 'mate' }
  g.frame.pilots.push(friend)
  const take = { kind: 'take' as const, x: 0, y: 0, z: 0, who: b.id, team: a.team }
  assert.equal(view.present({ ...take, who: friend.id }, g.frame, a, 50)?.cue, 'take')
  assert.equal(view.present({ ...take, team: '*' }, g.frame, a, 100), undefined)
  assert.equal(view.present({ ...take, team: b.team }, g.frame, a, 150), undefined)
  view.watching = true
  assert.equal(view.present(take, g.frame, a, 200), undefined)
  assert.equal(view.flagAlertUntil, 0)
})
