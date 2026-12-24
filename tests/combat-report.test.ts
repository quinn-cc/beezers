import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backstop, equip, game, place, step } from './fixture.js'
import { combatReport } from '../src/client/combat-report.js'
import { decode, encode } from '../src/shared/wire.js'

test('Stealth and Cloaking conceal identity until the viewer has Seer', () => {
  for (const power of ['stealth', 'cloaking']) {
    const { a, b, g } = game()
    equip(g, b, power)
    const hidden = g.combat.identify(a)!
    assert.equal(hidden.other, undefined)
    assert.equal(hidden.source, undefined)
    assert.equal(combatReport(hidden, g), 'No tank in sight')
    equip(g, a, 'seer')
    const seen = g.combat.identify(a)!
    assert.equal(seen.other, b.id)
    assert.match(combatReport(seen, g), /^Brook \(Blue Team\) with (Stealth|Cloaking) \(/)
  }
})

test('identification snapshots a power, an objective or an empty slot', () => {
  const { a, b, g } = game()
  assert.equal(combatReport(g.combat.identify(a)!, g), 'Brook (Blue Team) with no flag')
  equip(g, b, 'laser')
  const identified = g.combat.identify(a)!
  g.flags.clear(b)
  g.goals.assign(g.frame.teamFlags[0], b)
  assert.equal(combatReport(identified, g), 'Brook (Blue Team) with Laser (L)')
  assert.equal(combatReport(g.combat.identify(a)!, g), 'Brook (Blue Team) with the Red Team flag')
})

test('shot reports use the firing loadout even if the shooter changes flags before impact', () => {
  for (const health of [1, 2]) {
    const { a, b, g } = game()
    b.hp = g.catalog.physics.health = health
    equip(g, a, 'high-speed')
    g.combat.fire(a)
    g.flags.clear(a)
    equip(g, a, 'laser')
    step(g, 25)
    const msg = decode(encode(g.frame))
    if (msg.op !== 'frame') assert.fail()
    const report = msg.frame.events.find((e) => e.kind === (health === 1 ? 'blast' : 'hit') && e.who === b.id)
    assert.ok(report)
    assert.equal(report.source?.flag, 'high-speed')
    assert.match(combatReport(report, g, a), /^Shot by April \(Red Team\) with High Speed /)
    const kills = msg.frame.reports?.filter((line) => line.text.includes('got shot'))
    assert.deepEqual(
      kills,
      health === 1
        ? [
            {
              team: b.team,
              nameLength: 5,
              text: 'Brook got shot by April',
              by: { team: a.team, nameLength: 5 },
            },
          ]
        : [],
    )
  }
})

test('flag reports retain names after leaving and carry no pickup ID, location or audio', () => {
  const { g, a } = game()
  equip(g, a, 'laser')
  g.flags.clear(a, true)
  g.flags.clear(a, true)
  g.remove(a.id)
  const packet = decode(encode(g.frame))
  if (packet.op !== 'frame') assert.fail()
  assert.deepEqual(packet.frame.reports, [
    { team: a.team, nameLength: 5, text: 'April grabbed Laser flag' },
    { team: a.team, nameLength: 5, text: 'April dropped Laser flag' },
  ])
  assert.ok(packet.frame.pickups.every((p) => !('flag' in p)))
  assert.equal(packet.frame.events.filter((e) => e.kind === 'drop').length, 1)
  g.drainEvents()
  assert.equal(g.frame.reports, undefined)
})

test('both friendly and enemy carriers use the room’s team name in the public log', () => {
  const { g, a, b } = game()
  const flag = g.frame.teamFlags[0]
  for (const p of [a, b]) {
    g.goals.assign(flag, p)
    g.goals.release(p)
  }
  assert.deepEqual(g.frame.reports, [
    { team: a.team, nameLength: 5, text: 'April grabbed Red Team flag' },
    { team: a.team, nameLength: 5, text: 'April dropped Red Team flag' },
    { team: b.team, nameLength: 5, text: 'Brook grabbed Red Team flag' },
    { team: b.team, nameLength: 5, text: 'Brook dropped Red Team flag' },
  ])
  g.countdown(3)
  assert.equal(g.frame.reports, undefined)
})

test('a pass and a dropped neutral objective use the game’s own terms', () => {
  for (const mode of ['relay', 'crown'] as const) {
    const { g, a } = game({ mode })
    g.goals.assign(g.frame.teamFlags[0], a)
    g.goals.release(a, mode === 'relay')
    assert.deepEqual(
      g.frame.reports?.map((line) => line.text),
      mode === 'relay'
        ? ['April grabbed the baton', 'April passed the baton']
        : ['April grabbed the crown', 'April dropped the crown'],
    )
  }
})

test('defeat publishes one drop and one death, without a second spatial effect', () => {
  for (const contact of [false, true]) {
    const { g, a, b } = game()
    if (contact) equip(g, a, 'steamroller')
    equip(g, b, 'quick-turn')
    g.drainEvents()
    if (contact) {
      place(b, 0, 9)
      step(g, 1, a, { drive: 1 })
    } else {
      g.combat.fire(a)
      step(g, 25)
    }
    assert.equal(b.hp, 0)
    g.combat.eliminate(b)
    assert.deepEqual(g.frame.reports, [
      { team: b.team, nameLength: 5, text: 'Brook dropped Quick Turn flag' },
      {
        team: b.team,
        nameLength: 5,
        text: contact ? 'Brook got run over by April' : 'Brook got shot by April',
        by: { team: a.team, nameLength: 5 },
      },
    ])
    assert.ok(g.frame.events.every((e) => e.kind !== 'drop'))
  }
})

test('Rogue ricochets, manual elimination and capture wipes never credit a phantom shooter', () => {
  const duel = game({ mode: 'solo' }, backstop)
  equip(duel.g, duel.a, 'laser')
  duel.g.drainEvents()
  duel.g.combat.fire(duel.a)
  const self = duel.g.frame.events.find((e) => e.kind === 'blast' && e.who === duel.a.id)!
  assert.equal(combatReport(self, duel.g), 'shot myself')
  assert.deepEqual(duel.g.frame.reports, [
    { team: 'rogue', nameLength: 5, text: 'Brook got shot by April', by: { team: 'rogue', nameLength: 5 } },
    { team: 'rogue', nameLength: 5, text: 'April dropped Laser flag' },
    { team: 'rogue', nameLength: 5, text: 'April caught a ricochet' },
  ])

  const { g, a, b } = game({ captureWipe: true })
  const c = g.add('c', 'Casey', b.team, a.model, { selection: 'exact' })
  place(c, 12, 0)
  equip(g, b, 'laser')
  g.goals.assign(g.frame.teamFlags[1], a)
  g.goals.assign(g.frame.teamFlags[0], c)
  place(a, ...g.base(a))
  g.drainEvents()
  for (let i = 0; i < 256; i++) g.emit('spark', a, a.id)
  g.goals.update()
  assert.deepEqual(g.frame.reports, [
    { team: b.team, nameLength: 5, text: 'Brook dropped Laser flag' },
    { team: b.team, nameLength: 5, text: 'Brook died in the capture' },
    { team: c.team, nameLength: 5, text: 'Casey dropped Red Team flag' },
    { team: c.team, nameLength: 5, text: 'Casey died in the capture' },
  ])
  const blast = g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)!
  assert.equal(combatReport(blast, g), 'Your flag was captured')
  g.drainEvents()
  g.combat.eliminate(a)
  assert.deepEqual(g.frame.reports, [{ team: a.team, nameLength: 5, text: 'April died' }])
})
