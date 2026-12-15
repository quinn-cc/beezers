import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { network, policies } from '../src/server/network.js'
import { channels, type Policy } from '../src/server/policy.js'
import { ability } from '../src/server/perception.js'
import trained from '../src/server/models/duelist.json' with { type: 'json' }
import samples from './fixtures/bot-parity.json' with { type: 'json' }
import { game, place } from './fixture.js'
import { rulesSchema } from '../src/shared/content.js'

test('the bundled model matches PyTorch for simulated turns, reversing, jumps and firing', () => {
  const file = readFileSync(new URL('../src/server/models/duelist.json', import.meta.url))
  assert.equal(createHash('sha256').update(file).digest('hex'), samples.sha256)
  const pick = policies(trained)
  const net = pick('capture')
  assert.equal(net, pick('crown'))
  assert.equal(net, pick('relay'))
  assert.equal(pick('skirmish'), pick('solo'))
  assert.notEqual(net, pick('solo'))
  const shots = new Set<boolean>()
  const jumps = new Set<boolean>()
  for (const { x, y, duel } of samples.vectors) {
    const v = Float32Array.from(x)
    const brawl = pick('skirmish').forward(v)
    for (let i = 0; i < 4; i++) assert.ok(Math.abs(duel[i] - brawl[i]) < 0.0005, 'Duel output ' + i)
    const result = net.forward(v)
    assert.equal(result.length, 4)
    for (let i = 0; i < result.length; i++)
      assert.ok(Math.abs(y[i] - result[i]) < 0.0005, 'PyTorch mismatch at output ' + i)
    const action = net.act(v)
    assert.equal(action.fire, y[2] >= trained.thresholds[0])
    assert.equal(action.jump, y[3] >= trained.thresholds[1])
    shots.add(action.fire)
    jumps.add(action.jump)
    assert.ok(action.drive >= -0.5 && action.drive <= 1 && Math.abs(action.turn) <= 1)
    assert.deepEqual([...v], x)
  }
  assert.equal(shots.size, 2)
  assert.equal(jumps.size, 2)
})

test('rejects stale feature order, corrupt parameters, invalid thresholds and input sizes', () => {
  assert.throws(() => network({ ...trained, channels: [...channels].reverse() }), /schema/)
  const bad = structuredClone(trained)
  bad.layers[0].weight[0] = NaN
  assert.throws(() => network(bad), /weights/)
  bad.layers[0].weight.pop()
  assert.throws(() => network(bad), /weights/)
  assert.throws(() => network({ ...trained, thresholds: [0, Infinity] }), /output/)
  assert.throws(() => network(trained).act(new Float32Array(12)), /observation/)
})

test('Neural is optional and shares Ace perception and reaction delay', () => {
  assert.deepEqual(ability.ace, ability.neural)
  const defaults = game().g.catalog.defaults
  assert.equal(defaults.difficulty, 'pilot')
  assert.equal(rulesSchema.parse({ ...defaults, difficulty: 'neural' }).difficulty, 'neural')
  assert.equal(rulesSchema.safeParse({ ...defaults, difficulty: 'remote-model' }).success, false)
})

function actions(level: 'ace' | 'neural', policy?: Policy) {
  const { a, b, g } = game({ mode: 'skirmish', difficulty: level })
  place(b, 2, -35)
  if (policy) g.bots.setPolicy(a.id, policy)
  const plan = []
  for (let i = 0; i < 42; i++) {
    g.frame.tick = i
    plan.push({ ...g.bots.think(a) })
  }
  for (const cmd of plan.slice(0, ability[level].delay)) assert.ok(!Object.values(cmd).some(Boolean))
  return plan
}
test('the live Neural option drives with the exported policy and respects the input cadence', () => {
  let calls = 0
  const student = network(trained, 'skirmish')
  const direct = actions('neural')
  const override = actions('ace', {
    act(x) {
      calls++
      assert.equal(x.length, channels.length)
      assert.ok(x.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
      return student.act(x)
    },
  })
  assert.ok(calls > 3 && calls <= Math.ceil((42 - ability.neural.delay) / ability.neural.cadence))
  assert.deepEqual(direct, override)
  assert.deepEqual(direct, actions('neural'))
  assert.notDeepEqual(direct, actions('ace'))
  const altered = actions('neural', { act: () => ({ drive: -0.3, turn: -0.37, fire: false, jump: false }) })
  assert.notDeepEqual(direct, altered)
  const sub = altered[ability.neural.delay]
  assert.equal(sub.drive, -0.3)
  assert.equal(sub.turn, -0.37)
  assert.equal(sub.fire, false)
})
