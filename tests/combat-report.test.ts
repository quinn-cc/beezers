import { test } from 'node:test'
import assert from 'node:assert/strict'
import { equip, game, step } from './fixture.js'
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
  g.goals.assign(g.frame.banners[0], b)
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
  }
})
