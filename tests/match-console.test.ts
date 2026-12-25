import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MatchConsole } from '../src/client/match-console.js'
import { defaultPrefs } from '../src/client/profile.js'
import { consoleParts } from '../src/client/console-text.js'
import { decode, encode } from '../src/shared/wire.js'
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

test('local guest and all-chat filters still allow server notices', () => {
  const { view, chat, messages } = setup()
  view.commands.blocked.add('-')
  assert.equal(view.message(chat), undefined)
  assert.equal(view.message({ ...chat, registered: true }), 'chat')
  view.message({ op: 'notice', sender: chat.name, lines: ['guest to admins'] })
  view.commands.blocked.add('*')
  assert.equal(view.message({ ...chat, registered: true }), undefined)
  view.message({ op: 'notice', lines: ['server'] })
  assert.deepEqual(messages, [['server']])
  assert.equal(view.chat.length, 1)
  view.commands.blocked.clear()
  assert.equal(view.message(chat), 'chat')
})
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
  assert.equal(view.present({ ...where, kind: 'drop' }, g.frame, a, 100)?.cue, 'drop')
  assert.equal(view.notice, undefined)
  assert.equal(view.feed.length, 1)
  view.present({ ...where, kind: 'door', info: 'blocked' }, g.frame, a, 200)
  assert.equal(view.feed.at(-1)?.text, 'Portal blocked')
  const warning = view.notice
  view.present({ ...where, kind: 'drop' }, g.frame, a, 240)
  assert.equal(view.notice, warning)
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
  const flag = g.frame.teamFlags.find((teamFlag) => teamFlag.team === a.team)!
  g.goals.assign(flag, a)
  assert.equal(view.present(g.frame.events.at(-1)!, g.frame, a, 50)?.cue, 'pickup')
  assert.equal(view.flagAlertUntil, 0)
  assert.equal(view.flagNotice, undefined)
  assert.ok(g.goals.transfer(a, b))
  const theft = g.frame.events.at(-1)!
  assert.equal(view.present(theft, g.frame, a, 100)?.cue, 'alert')
  assert.equal(view.flagAlertUntil, 3100)
  view.present({ ...theft, kind: 'drop', who: a.id }, g.frame, a, 150)
  assert.equal(view.notice, undefined)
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
  assert.equal(view.present({ ...take, who: friend.id }, g.frame, a, 50), undefined)
  assert.equal(view.present({ ...take, team: '*' }, g.frame, a, 100), undefined)
  assert.equal(view.present({ ...take, team: b.team }, g.frame, a, 150), undefined)
  view.watching = true
  assert.equal(view.present(take, g.frame, a, 200), undefined)
  assert.equal(view.present({ ...take, who: friend.id, team: b.team }, g.frame, a, 220), undefined)
  assert.equal(view.flagAlertUntil, 0)
  assert.equal(view.flagNotice, undefined)
})

test('personal pickups and team grabs share text but only teammates play the team sound', () => {
  const { g, view, a, b } = setup()
  const mate = { ...a, name: 'Wing Mate', id: 'mate' }
  g.frame.pilots.push(mate)
  const away = g.frame.teamFlags.find((f) => f.team === b.team)!
  g.goals.assign(away, a)
  const own = g.frame.events.at(-1)!
  assert.equal(view.present(own, g.frame, a, 40)?.cue, 'pickup')
  assert.deepEqual(view.flagNotice, { text: 'Team flag grab!', time: 3040, warning: false })
  assert.ok(g.goals.transfer(a, mate))
  const team = { ...g.frame.events.at(-1)!, x: 470 }
  assert.equal(view.present(team, g.frame, a, 120)?.cue, 'take')
  assert.deepEqual(view.flagNotice, { text: 'Team flag grab!', time: 3120, warning: false })
  view.present({ ...team, kind: 'drop', who: a.id }, g.frame, a, 150)
  assert.equal(view.flagNotice?.time, 3120)
  assert.equal(view.notice, undefined)
  assert.equal(view.flagAlertUntil, 0)
  view.acceptReports(g.frame.round + 1, [])
  assert.equal(view.flagNotice, undefined)
})

test('capture notices distinguish the scoring side, the wiped side and an unrelated team', () => {
  const { g, view, a, b } = setup()
  const score = { kind: 'score' as const, who: b.id, team: b.team, info: a.team, x: 450, y: 0, z: 0 }
  assert.equal(view.present({ ...score, info: 'finches' }, g.frame, a, 10), undefined)
  assert.equal(view.flagNotice, undefined)
  assert.equal(
    view.present({ ...score, who: a.id, team: a.team, info: b.team }, g.frame, a, 50)?.cue,
    'score',
  )
  assert.deepEqual(view.flagNotice, {
    text: 'Flag captured!',
    detail: 'April (Red Team)',
    warning: false,
    time: 3050,
  })
  assert.equal(view.present({ ...score, kind: 'take', team: a.team }, g.frame, a, 100)?.cue, 'alert')
  assert.equal(view.present(score, g.frame, a, 200)?.cue, 'lost')
  view.present({ ...score, kind: 'blast', who: a.id, info: 'capture' }, g.frame, a, 200)
  assert.equal(view.flagAlertUntil, 0)
  assert.deepEqual(view.flagNotice, {
    text: 'Your flag was captured!',
    detail: 'Brook (Blue Team)',
    warning: true,
    time: 4200,
  })
  assert.deepEqual(consoleParts(view.feed.at(-1)!), [
    { name: b.name, team: b.team },
    ' captured the Red Team flag',
  ])
})

test('console colors only exact names, even with spaces, markup, overlapping names and dropped pilots', () => {
  const { g, view, a, b, chat } = setup()
  a.name = 'Laser'
  b.name = '<b>Laser</b> X'
  g.report(b, 'got shot by', a)
  g.report(a, 'grabbed Laser flag')
  const wire = decode(encode(g.frame))
  if (wire.op !== 'frame') assert.fail()
  g.remove(b.id)
  view.acceptReports(g.frame.round, wire.frame.reports)
  assert.deepEqual(consoleParts(view.feed[0]), [
    { name: b.name, team: b.team },
    ' got shot by ',
    { name: a.name, team: a.team },
  ])
  assert.deepEqual(consoleParts(view.feed[1]), [{ name: a.name, team: a.team }, ' grabbed Laser flag'])
  view.message({ ...chat, name: a.name, id: a.id, action: true, team: true, text: 'Laser <i>Laser</i>' })
  assert.deepEqual(consoleParts(view.feed.at(-1)!), [
    '* [Team] ',
    { name: a.name, team: a.team },
    ' Laser <i>Laser</i>',
  ])
  const old = { text: 'Unstyled line' }
  assert.deepEqual(consoleParts(old), [old.text])
  assert.deepEqual(consoleParts({ ...old, names: [{ start: 0, length: 999, team: a.team }] }), [old.text])
})

test('the top message shows the latest incoming chat or server line for three seconds, independently of gameplay', () => {
  const { view, a, b, chat, g } = setup()
  view.note('Launch ready', '#ffddaa', 1750, 100)
  view.flagAlertUntil = 950
  view.message(chat, 200)
  const first = view.messageAlert!
  assert.deepEqual(consoleParts(first), [{ name: b.name, team: b.team }, ': Hello'])
  assert.equal(first.time, 3200)
  assert.equal(view.feed[0].prefix, b.name)
  view.message({ ...chat, id: a.id, name: a.name, text: 'my echo' }, 300)
  assert.equal(view.messageAlert, first)
  assert.equal(view.feed.at(-1)?.text, 'my echo')
  view.message({ ...chat, team: true, action: true }, 400)
  assert.equal(view.messageAlert?.text, '* [Team] Brook Hello')
  view.message({ ...chat, to: a.id }, 500)
  assert.equal(view.messageAlert?.prefix, 'From Brook:')
  assert.equal(view.messageAlert?.time, 3500)
  view.commands.blocked.add(b.name.toLowerCase())
  view.message(chat, 600)
  view.message({ op: 'notice', sender: b.name, lines: ['blocked'] }, 630)
  assert.equal(view.messageAlert?.time, 3500)
  view.engine.prefs.chat = false
  view.engine.prefs.showConsole = false
  view.group = 'chat'
  view.message({ op: 'notice', kind: 'highlight', lines: ['Intro', 'Watch out!', ''] }, 700)
  assert.equal(view.engine.prefs.showConsole, false)
  assert.equal(view.group, 'chat')
  assert.equal(view.feed.at(-1)?.text, 'Watch out!')
  assert.equal(view.feed.at(-1)?.group, 'server')
  assert.equal(view.messageAlert?.text, 'Watch out!')
  assert.equal(view.messageAlert?.color, '#ffe06b')
  assert.equal(view.messageAlert?.time, 3700)
  assert.equal(view.flagAlertUntil, 950)
  assert.equal(view.notice?.text, 'Launch ready')
  view.acceptReports(g.frame.round + 1, undefined)
  assert.equal(view.messageAlert, undefined)
})
