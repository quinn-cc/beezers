import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { catalog, equip, game, place, step } from './fixture.js'
import { encode, decode } from '../src/shared/wire.js'
import { identifiesCarrier, identifiesFlags, visible } from '../src/shared/vision.js'
import { blockSchema } from '../src/shared/content.js'
import { HZ, neutral } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'

test('only the selected short codes ship, with positive flags lasting until released', () => {
  const values = Object.values(catalog.flags)
  const codes =
    'V QT JP T WG R F L MG GM SW SH CL ST ID BU G OO PZ US MQ A N IB CB SE SB SR TH IC IM VV DD GK LG HG AV FP FF'.split(
      ' ',
    )
  assert.deepEqual(values.map((f) => f.code).sort(), codes.sort())
  for (const f of values) {
    const { a, b, g } = game()
    place(b, 50, 50)
    equip(g, a, f.id)
    const data = decode(deflateRawSync(encode(g.frame)))
    assert.ok(data.op === 'frame' && data.frame.pilots[0].flag === f.id)
    step(g, 2, a, { drop: f.sticky })
    assert.equal(a.flag, f.id)
    step(g, (f.sticky ? 13 : 26) * HZ)
    assert.equal(a.flag, f.sticky ? '' : f.id)
    if (!f.sticky) {
      step(g, 1, a, { drop: true })
      assert.equal(a.flag, '')
      assert.equal(g.frame.pickups[0].flag, f.id)
    }
  }
})
test('sticky penalties clear on a knockout, resist being dropped, and can be omitted by a host', () => {
  const site = { at: [0, 12] as [number, number], pool: ['momentum'], cooldown: 3 }
  const { a, g } = game({}, { pickups: [site] })
  step(g, 1)
  assert.equal(a.flag, 'momentum')
  step(g, 1, a, { drop: true })
  assert.equal(a.flag, 'momentum')
  g.combat.fire(a)
  step(g, 20)
  assert.equal(a.flag, '')
  for (const flags of ['boosts', 'none'] as const)
    assert.equal(game({ flags }, { pickups: [site] }).g.frame.pickups.length, 0)
})
test('a dropped flag becomes transferable only after its three-second flight', () => {
  const { a, b, g } = game()
  equip(g, a, 'quick-turn')
  step(g, 1, a, { drop: true })
  place(b, a.x, a.z)
  place(a, 24, -15)
  step(g, 179)
  assert.equal(b.flag, '')
  step(g, 2)
  assert.equal(b.flag, 'quick-turn')
  assert.equal(g.frame.pickups.length, 0)
})
test('a carrier cannot acquire a power and the drop command releases the objective instead', () => {
  const { a, b, g } = game()
  place(a, ...g.base(b))
  step(g, 1)
  assert.equal(a.teamFlag, b.team)
  g.frame.pickups.push({ id: 1, flag: 'shield', x: a.x, y: a.y, z: a.z, cooldown: 0, expires: 8 })
  step(g, 3)
  assert.equal(a.flag, '')
  step(g, 1, a, { drop: true })
  assert.equal(a.flag + a.teamFlag, '')
  assert.equal(g.frame.teamFlags[1].owner, '')
})
test('independent shot slots, single press and a one-hit defeat', () => {
  const { a, b, g } = game()
  g.input(a.id, { op: 'input', seq: 1, ...neutral(), fire: true, held: true })
  step(g, 5)
  assert.equal(g.frame.shots.length, 1)
  assert.equal(a.slots.filter(Boolean).length, 1)
  assert.equal(a.cooldown, 0)
  g.combat.fire(a)
  g.combat.fire(a)
  g.combat.fire(a)
  assert.equal(g.frame.shots.length, 3)
  assert.ok(a.cooldown > 3)
  step(g, 15)
  assert.equal(b.hp, 0)
  assert.equal(b.losses, 1)
  assert.equal(a.kills, 1)
  step(g, 191)
  assert.equal(a.slots.filter(Boolean).length, 2)
  assert.equal(a.cooldown, 0)
})
test('a click to restart during the delay queues the next life', () => {
  const { a, b, g } = game()
  g.combat.fire(a)
  step(g, 20)
  assert.equal(b.hp, 0)
  step(g, 1, b, { identify: true })
  assert.ok(b.queued && !b.hp)
  step(g, 120)
  assert.equal(b.hp, 1)
  assert.equal(b.queued, false)
  assert.deepEqual(b.slots, [0, 0, 0])
})
test('ordinary rounds follow the heading without automatic vertical or horizontal correction', () => {
  const { a, b, g } = game()
  place(b, 4.4, -48)
  g.combat.fire(a)
  assert.equal(g.frame.shots[0].yaw, 0)
  step(g, 48)
  assert.equal(b.hp, 1)
  place(b, 0, -12, 0, 6)
  b.grounded = false
  g.combat.fire(a)
  assert.equal(g.frame.shots.at(-1)?.pitch, 0)
  step(g, 20)
  assert.equal(b.hp, 1)
})
test('a guided shot requires Use and follows a new selection in flight', () => {
  const { a, b, g } = game()
  place(b, 5, -145)
  equip(g, a, 'guided-missile')
  g.combat.fire(a)
  step(g, 9)
  assert.equal(g.frame.shots[0].yaw, 0)
  step(g, 1, a, { use: true })
  assert.equal(a.lock, b.id)
  assert.ok(g.frame.shots[0].yaw > 0)
  const c = g.add('c', 'Cedar', a.team, a.model)
  c.team = b.team
  place(c, -4, -64)
  c.protected = 0
  a.yaw = -0.05
  step(g, 1, a, { use: true })
  assert.equal(a.lock, c.id)
  equip(g, c, 'stealth')
  assert.equal(a.lock, '')
  g.combat.use(a)
  assert.notEqual(a.lock, c.id)
})
test('Shield drops on its third hit, leaving the next hit lethal', () => {
  const { a, b, g } = game()
  equip(g, b, 'shield')
  for (const left of [2, 1]) {
    g.combat.pulse(a, 30)
    assert.equal(b.shield, left)
    assert.equal(b.flag, 'shield')
    assert.equal(b.hp, 1)
  }
  g.combat.fire(a)
  step(g, 16)
  assert.equal(b.shield, 0)
  assert.equal(b.flag, '')
  assert.equal(g.frame.pickups[0].flag, 'shield')
  assert.equal(b.hp, 1)
  g.combat.fire(a)
  step(g, 16)
  assert.equal(b.hp, 0)
})
test('optical concealment and radar concealment affect different instruments', () => {
  const { a, b, g } = game({ ricochet: false })
  equip(g, b, 'stealth')
  assert.ok(visible(a, b, g, 'scene') && !visible(a, b, g, 'radar'))
  equip(g, b, 'cloaking')
  assert.ok(!visible(a, b, g, 'scene') && visible(a, b, g, 'radar'))
  equip(g, a, 'laser')
  g.combat.fire(a)
  assert.equal(b.hp, 1)
  g.flags.clear(b)
  g.combat.fire(a)
  assert.equal(b.hp, 0)
})
test('Identify reveals visible carried powers while respecting stealth and cloaking', () => {
  const { a, b, g } = game()
  equip(g, b, 'wings')
  assert.ok(!identifiesCarrier(a, b, g))
  equip(g, a, 'identify')
  place(b, 0, -140)
  assert.ok(identifiesFlags(a, g))
  assert.ok(identifiesCarrier(a, b, g))
  for (const id of ['stealth', 'cloaking']) {
    equip(g, b, id)
    assert.ok(!identifiesCarrier(a, b, g))
  }
  a.hp = 0
  assert.ok(!identifiesFlags(a, g))
  a.hp = 1
  g.flags.clear(a)
  assert.ok(!identifiesFlags(a, g))
})
test('drive modifiers scale linear speed, turning and inertia', () => {
  const { a, g } = game()
  equip(g, a, 'high-speed')
  move(a, { ...neutral(), drive: 1 }, g)
  assert.equal(a.vz, -37.5)
  equip(g, a, 'quick-turn')
  move(a, { ...neutral(), turn: 1 }, g)
  assert.equal(a.spin, Math.PI / 2)
  equip(g, a, 'momentum')
  move(a, { ...neutral(), drive: 1 }, g)
  assert.ok(Math.hypot(a.vx, a.vz) < 1 && a.spin > 1)
})
test('directional penalties block only the disabled axis', () => {
  for (const [flag, turn, drive] of [
    ['left-turn-only', 1, 1],
    ['right-turn-only', -1, 1],
    ['forward-only', 1, -1],
    ['reverse-only', 1, 1],
    ['reverse-controls', 1, 1],
  ] as const) {
    const { a, g } = game()
    equip(g, a, flag)
    move(a, { ...neutral(), turn, drive }, g)
    if (flag === 'reverse-controls') assert.ok(a.spin < 0 && a.vz > 0)
    else if (flag.includes('turn')) assert.ok(!a.spin && a.vz < 0)
    else assert.ok(a.spin && !a.vz)
  }
})
test('jump permission, grounding and flight are independent', () => {
  const { a, g } = game({ jump: false })
  step(g, 1, a, { jump: true })
  assert.ok(a.grounded)
  equip(g, a, 'jumping')
  step(g, 1, a, { jump: true, drive: 1 })
  assert.ok(!a.grounded)
  step(g, 60, a, { drive: -1, turn: 1 })
  assert.equal(a.vz, -25)
  assert.equal(a.spin, 0)
  equip(g, a, 'wings')
  step(g, 1, a, { drive: -1, turn: 1, jump: true })
  assert.ok(a.vz > 0 && a.spin > 0 && a.jumps === 1 && a.vy > 18)
  for (const pump of [2, 3]) {
    assert.ok(move(a, { ...neutral(), jump: true }, g).jump)
    assert.equal(a.jumps, pump)
  }
  assert.ok(!move(a, { ...neutral(), jump: true }, g).jump)
  g.rules.jump = true
  place(a, 0, 0)
  equip(g, a, 'no-jumping')
  step(g, 1, a, { jump: true })
  assert.ok(a.grounded)
})
test('rapid and automatic fire use separate timing, hold and release semantics', () => {
  const { a, b, g } = game()
  place(b, 60, 30)
  equip(g, a, 'rapid-fire')
  step(g, 4, a, { held: true })
  assert.equal(g.frame.shots.length, 0)
  g.combat.fire(a)
  assert.equal(a.slots[0], 1.75)
  assert.equal(g.frame.shots[0].speed, 150)
  equip(g, a, 'machine-gun')
  assert.equal(a.slots.length, 10)
  step(g, 13, a, { held: true })
  assert.equal(g.frame.shots.length, 1)
  assert.equal(g.frame.events.filter((e) => e.kind === 'beam' && e.info === 'machine-gun').length, 6)
  assert.ok(Math.abs(a.reload - 0.98 / 3) < 1e-9)
  assert.equal(a.slots.filter(Boolean).length, 7)
  step(g, 40)
  assert.equal(g.frame.shots.length, 1)
  equip(g, a, 'trigger-happy')
  assert.equal(a.slots.length, 3)
  step(g, 5)
  assert.equal(a.slots.filter(Boolean).length, 3)
})
test('cover stops a bolt, a reflection can hit its owner, and a wave passes through', () => {
  const { g, a, b } = game(
    { ricochet: false },
    { blocks: [blockSchema.parse({ at: [0, 0], size: [20, 1], height: 8 })] },
  )
  g.combat.fire(a)
  step(g, 20)
  assert.equal(b.hp, 1)
  equip(g, a, 'shock-wave')
  g.combat.fire(a)
  step(g, 18)
  assert.equal(b.hp, 0)
  equip(g, a, 'ricochet')
  g.combat.fire(a)
  step(g, 18)
  assert.equal(a.hp, 0)
})
