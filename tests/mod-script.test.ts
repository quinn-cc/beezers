import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { Match } from '../src/server/match.js'
import { applyMods, compileMod, verifyMod, type ModInput } from '../src/shared/mods.js'
import { DT } from '../src/shared/types.js'
import { validateRules } from '../src/shared/validate.js'
import { catalog, game, place, step } from './fixture.js'

const header = {
  api: 1,
  id: 'leap',
  name: 'Leap',
  version: '1.0.0',
  author: 'Pilot',
  description: 'Jump test.',
}
const pack = (script: string, settings?: ModInput['settings']) => compileMod({ ...header, script, settings })

function room(source: ReturnType<typeof pack>, values?: Record<string, number | boolean>) {
  assert.equal(source.info.scripted, true)
  const checked = verifyMod(source.info, new TextEncoder().encode(source.payload))
  const base = applyMods(catalog, [checked.pack])
  const rules = validateRules(base, {
    ...catalog.defaults,
    world: { gravity: 10, health: 2, protection: 0 },
    teams: ['kites', 'rays'],
    fill: 0,
    modSettings: values && { leap: values },
  })
  const g = new Match({ ...base, maps: { windward: game().g.map } }, rules)
  const p = g.add('a', 'River', 'kites', 'comet')
  place(p, 0, 0)
  g.drainEvents()
  return { g, p }
}

test('the script guide examples compile as inline, packaged and declarative handlers', () => {
  const guide = readFileSync('docs/MOD-SCRIPTS.md', 'utf8')
  const [example, declarative] = Array.from(guide.matchAll(/```json\s+([\s\S]*?)```/g), ([, json]) =>
    JSON.parse(json),
  )
  const script = guide.match(/```js\s+([\s\S]*?)```/)![1]
  for (const source of [example.script, script]) {
    const { g, p } = room(pack(source, example.settings), { lifetime: 5, boost: false })
    step(g, 1, p, { jump: true })
    assert.equal(g.frame.echoes[0]?.life, 5 - DT)
  }
  compileMod({ ...header, ...declarative })
})

test('script and ability mines honor the pilot and room projectile limits', () => {
  const { g, p } = room(pack('function jump() { mine(2) }'))
  step(g, 1, p, { jump: true })
  assert.equal(g.frame.shots.length, 1)
  for (let i = 0; i < 30; i++) g.combat.mine(p)
  assert.equal(g.frame.shots.length, 30)
  for (let i = 0; i < 15; i++) {
    const other = { ...p, id: 'pilot-' + i }
    for (let j = 0; j < 30; j++) g.combat.mine(other)
  }
  assert.equal(g.frame.shots.length, 420)
})

test('script-only packs can branch on host state and scoped world settings', () => {
  const record = pack(
    `
    function jump() {
      if (!pilot.grounded && pilot.jumps === 0 && pilot.team === 'kites') {
        if (settings.boost && world.speed >= 20) {
          surge(settings['boost-time'] + world.gravity / 10, 2)
        } else {
          decoy(2, 4)
        }
      }
    }
    function land() {
      if (event.impact >= world.jump && (pilot.health < 2 || pilot.flag !== '')) repair(1)
    }
  `,
    [
      { id: 'boost', label: 'Boost', default: false },
      { id: 'boost-time', label: 'Boost time', default: 1, min: 0.25, max: 3 },
    ],
  )
  const a = room(record, { boost: true, 'boost-time': 1.75 })
  const b = room(record)
  for (const { g, p } of [a, b]) step(g, 1, p, { jump: true })
  assert.equal(a.p.surge, 2.75)
  assert.equal(a.g.frame.echoes.length, 0)
  assert.equal(b.p.surge, 0)
  assert.equal(b.g.frame.echoes.length, 1)
  Object.assign(a.p, { hp: 1, y: 0.1, grounded: false, vy: -22 })
  a.g.advance()
  assert.equal(a.p.hp, 2)
  assert.throws(() => room(record, { boost: 1 }), /on or off/)
  assert.throws(() => room(record, { 'boost-time': 4 }), /between/)
  assert.throws(() => room(record, { extra: true }), /Unknown setting/)
})

test('invalid arithmetic and dynamic out-of-range actions cannot bypass bounded effects', () => {
  const { g, p } = room(
    pack(`
    function jump() {
      pulse(world.speed * 3, 1)
      surge(2 / 0, 1)
      if (0 / 0 < 2) mine(1)
      else decoy(1, 1)
    }
  `),
  )
  step(g, 1, p, { jump: true })
  assert.equal(g.frame.shots.length, 0)
  assert.equal(g.frame.echoes.length, 0)
  assert.equal(p.surge, 0)
  assert.ok(!g.frame.events.some((event) => event.kind === 'wave'))
})

test('a pilot can trigger each event and effect pair once per cooldown, with no double registration', () => {
  const record = pack('function jump() { pulse(5, 5); pulse(12, 1) }')
  const { g, p } = room(record)
  for (let i = 0; i < 3; i++) {
    place(p, 0, 0)
    step(g, 1, p, { jump: true })
  }
  assert.deepEqual(
    g.frame.events.filter((e) => e.kind === 'wave').map((e) => e.value),
    [5],
  )
  assert.throws(() => applyMods(catalog, [record.pack, { ...record.pack, id: 'leap-two' }]), /Two triggers/)
  assert.throws(
    () =>
      compileMod({
        ...record.pack,
        triggers: [{ on: 'jump', effect: 'pulse', cooldown: 2, radius: 3 }],
      }),
    /Two triggers/,
  )
})

test('only bounded handlers, scalar fields, arithmetic, guards and approved direct effects are accepted', () => {
  const disallowed = [
    'globalThis.marker = true',
    'pilot.health = 100',
    'while (false) repair(1)',
    'for (;;) repair(1)',
    'jump()',
    'return repair(1)',
    'const n = 1',
    'try { repair(1) } catch {}',
    'if (false) window.alert(1)',
    'if (pilot.constructor) repair(1)',
    'if (pilot.flag.length > 0) mine(1)',
    'if (pilot["grounded"]) repair(1)',
    'if (settings[pilot.team]) mine(2)',
    'if (settings.missing) repair(3)',
    'if (pilot.health) mine(2)',
    'if (Math.random() > 0.5) repair(1)',
    'if (pilot.health == 0) repair(1)',
    'import("external")',
    'new Date()',
    'pulse.call(null, 2, 1)',
    'pulse(...[2, 1])',
    'pulse(50, 1)',
    'pulse(2, -2)',
    'pulse(2, true)',
    'mine(0)',
    'surge(0.1, 5)',
    'decoy(1, 2, 3)',
    'repair(1e999)',
    'repair(2 ** 4)',
    'repair(/pattern/)',
    'repair(1n)',
    'repair(1);'.repeat(5),
    'if (true) '.repeat(14) + 'mine(1)',
    'repair(' + '('.repeat(14) + '2' + ')'.repeat(14) + ')',
  ]
  for (const code of disallowed) assert.throws(() => pack('function jump() { ' + code + ' }'), Error, code)
  for (const source of [
    '',
    'function jump() {}',
    'function unknown() { mine(2) }',
    'function jump(pilot) { mine(2) }',
    'function jump() { mine(2) } function jump() { repair(2) }',
    'async function jump() { mine(2) }',
    'function* jump() { mine(2) }',
    'function jump() { mine(2) } mine(2)',
    'function jump() { mine(2) } /*' + '鳥'.repeat(4500) + '*/',
    'function jump() { repair(' + '('.repeat(4800) + '2' + ')'.repeat(4800) + ') }',
  ])
    assert.throws(() => pack(source))
  assert.throws(
    () =>
      pack('function jump() { pulse(settings.radius, 1) }', [
        { id: 'radius', label: 'Radius', min: 1, max: 100, default: 8 },
      ]),
    /between/,
  )
})
