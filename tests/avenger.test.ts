import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Controller, memory } from '../src/server/controller.js'
import { observe, ability } from '../src/server/perception.js'
import { readDriver } from '../src/server/sensors.js'
import { equip, game, place, step } from './fixture.js'

for (const power of [
  'high-speed',
  'laser',
  'machine-gun',
  'shield',
  'avenger',
  'shock-wave',
  'gruesome-killer',
]) {
  test('Avenger reverses one damaging ' + power + ' hit without a chain', () => {
    const { g, a, b } = game({ mode: 'skirmish' })
    equip(g, a, power)
    equip(g, b, 'avenger')
    if (power === 'shock-wave') place(b, 0, 1)
    g.combat.fire(a)
    step(g, 20)
    assert.equal(a.hp, 0)
    assert.equal(a.losses, 1)
    assert.equal(a.kills, 0)
    assert.equal(a.flag, '')
    assert.equal(b.losses, 0)
    assert.equal(b.hp, 1)
    assert.equal(b.flag, 'avenger')
    assert.equal(b.kills, 1)
    assert.equal(g.frame.scores[b.team], 1)
  })
}
test('Avenger checks carried flags at impact including a team flag', () => {
  for (const carrier of ['picked up', 'dropped', 'none', 'teamFlag']) {
    const { g, a, b } = game()
    if (carrier === 'dropped') equip(g, a, 'high-speed')
    equip(g, b, 'avenger')
    g.combat.fire(a)
    step(g, 2)
    assert.equal(g.frame.shots.length, 1)
    if (carrier === 'picked up') equip(g, a, 'high-speed')
    if (carrier === 'dropped') g.flags.clear(a)
    if (carrier === 'teamFlag') {
      a.teamFlag = b.team
      g.frame.teamFlags.find((f) => f.team === b.team)!.owner = a.id
    }
    step(g, 16)
    const returned = carrier === 'picked up' || carrier === 'teamFlag'
    assert.equal(a.losses, Number(returned), carrier)
    assert.equal(b.losses, Number(!returned), carrier)
    assert.equal(a.teamFlag, '')
    assert.equal(b.kills, Number(returned), carrier)
  }
})
test('Avenger leaves nonlethal transfer, contact and protected targets alone', () => {
  const { g, a, b } = game()
  equip(g, b, 'avenger')
  equip(g, a, 'thief')
  g.combat.fire(a)
  step(g, 6)
  assert.equal(a.flag, 'avenger')
  assert.equal(a.hp + b.hp, 2)
  const r = game()
  equip(r.g, r.a, 'steamroller')
  equip(r.g, r.b, 'avenger')
  place(r.b, r.a.x, r.a.z - 1)
  r.g.combat.ram(r.a)
  assert.equal(r.b.hp, 0)
  assert.equal(r.a.hp, 1)
  const safe = game()
  equip(safe.g, safe.a, 'high-speed')
  equip(safe.g, safe.b, 'avenger')
  safe.b.protected = 5
  safe.g.combat.fire(safe.a)
  step(safe.g, 20)
  assert.equal(safe.b.hp + safe.a.hp, 2)
})
test('A blueprint can enable reversal on another power without using the AV code', () => {
  const { g, a, b } = game()
  const f = g.catalog.flags.wings
  g.catalog.flags.wings = { ...f, chassis: { ...f.chassis, returnHit: 'flagCarrier' } }
  equip(g, a, 'quick-turn')
  equip(g, b, 'wings')
  g.combat.fire(a)
  step(g, 16)
  assert.equal(a.hp, 0)
  assert.equal(b.flag, 'wings')
})
test('bots learn about reversal from an identify readout only', () => {
  const decide = (power: string, identified: boolean) => {
    const { g, a, b } = game({ mode: 'skirmish' })
    equip(g, a, 'high-speed')
    equip(g, b, power)
    const p = readDriver(a, 0)
    const seen = observe(g, a)
    assert.equal(seen.contacts[0].identified, undefined)
    if (identified) seen.contacts[0].identified = power
    return new Controller(g).decide(p, memory(p, 'Alice'), 0, seen, ability.ace)
  }
  const unknown = decide('avenger', false)
  assert.deepEqual(unknown, decide('quick-turn', false))
  assert.equal(unknown.fire, true)
  const known = decide('avenger', true)
  assert.equal(known.drop, true)
  assert.equal(known.fire, false)
})
