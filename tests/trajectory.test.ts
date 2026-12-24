import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockSchema } from '../src/shared/content.js'
import { DT, HZ, neutral, type Shot } from '../src/shared/types.js'
import { randomSeed } from '../src/shared/geometry.js'
import { forecast, readTrail } from '../src/server/flight-path.js'
import { closestThreat, escapeDrive } from '../src/server/evasion.js'
import { ability, observe } from '../src/server/perception.js'
import { estimateAim, lineUp, threatened, trackTarget } from '../src/server/tactics.js'
import { equip, game, place } from './fixture.js'

const slab = (x: number, z: number, w = 60, d = 2, yaw = 0) =>
  blockSchema.parse({ at: [x, z], size: [w, d], height: 8, yaw })
const first = (g: ReturnType<typeof game>['g'], properties: Partial<Shot> = {}) => {
  const b = g.frame.pilots[1]
  g.combat.fire(b)
  const q = g.frame.shots.at(-1)
  assert.ok(q)
  return Object.assign(q, properties)
}

test('a fast shot and its forecast keep banking until expiry, including many contacts per step', () => {
  const { g } = game({}, { blocks: [slab(-1, 0, 1, 70), slab(1, 0, 1, 70)] })
  const q = first(g, { x: 0, z: 0, y: 6, yaw: Math.PI / 2, speed: 900, life: 0.4 })
  const path = forecast(g.map, readTrail(q, {}))
  assert.ok(path.length > 256)
  assert.ok(Math.abs(path.at(-1)!.end - q.life) < 1e-7)
  g.combat.update()
  assert.ok(q.bounces < -12)
  assert.equal(g.frame.shots[0], q)
  q.bounces = 4
  assert.equal(forecast(g.map, readTrail(q, {})).at(-1)!.banks, 4)
  g.combat.update()
  assert.equal(g.frame.shots.length, 0)
})

test('a shot moving away can return from behind, including during the observation delay', () => {
  const { a, g } = game({ difficulty: 'ace' }, { blocks: [slab(0, 36)] })
  const q = first(g, { x: 0, z: 22, y: 1.57, yaw: Math.PI })
  const original = structuredClone(q)
  const obs = observe(g, a)
  assert.equal(obs.incoming.length, 1)
  assert.equal(obs.incoming[0].seen, false)
  const d = closestThreat(a, obs, 8 / HZ, g)!
  assert.equal(d.banks, 1)
  assert.equal(d.warps, 0)
  assert.ok(d.eta > 0.15 && d.eta < 0.21)
  assert.ok(threatened(a, obs, 8 / HZ, g))
  assert.deepEqual(q, original)
  q.bounces = 0
  assert.equal(closestThreat(a, observe(g, a), 0, g), undefined)
  assert.deepEqual(closestThreat(a, obs, 8 / HZ, g), d, 'a delayed trail stays immutable')
  q.bounces = 2
  q.life = 0.25
  assert.equal(closestThreat(a, observe(g, a), 0, g), undefined)
  q.life = 1
  q.y = 6
  assert.equal(closestThreat(a, observe(g, a), 0, g), undefined)
})

test('a trail can start farther away than the old cutoff and cross a gate without a phantom connector', () => {
  const { a, g } = game(
    { difficulty: 'neural' },
    {
      gates: [
        [
          { at: [-150, 90], yaw: 0 },
          { at: [0, -24], yaw: 0 },
        ],
      ],
    },
  )
  const q = first(g, { x: -150, z: 98, yaw: 0 })
  const s = observe(g, a)
  const path = forecast(g.map, s.incoming[0].trail)
  assert.equal(path[0].to.z, 90)
  assert.equal(path[1].from.x, 0)
  const threat = closestThreat(a, s, 0.13, g)
  assert.ok(threat && threat.warps === 1 && threat.eta < 0.29)
  place(a, -75, 33)
  assert.equal(closestThreat(a, s, 0, g), undefined)
  place(a, 0, 12)
  q.gateCd = 0.1
  assert.equal(closestThreat(a, observe(g, a), 0, g), undefined)
})

test('check the entire flight, not just the nearest 48 streaks or first second', () => {
  const { a, g } = game({ difficulty: 'neural' }, { blocks: [slab(0, 111)] })
  const q = first(g, { x: 0, z: 23, yaw: Math.PI })
  for (let i = 0; i < 52; i++) g.frame.shots.unshift({ ...q, id: 200 + i, x: 5, z: 12, y: 15, yaw: i / 10 })
  const s = observe(g, a)
  const threat = closestThreat(a, s, 0.13, g)
  assert.ok(threat && threat.eta > 1.45 && threat.banks === 1)
  assert.equal(threatened(a, s, 0.13, g), false, 'no premature jump')
  g.frame.shots.reverse()
  assert.deepEqual(closestThreat(a, observe(g, a), 0.13, g), threat)
})

test('own returning trails count when friendly fire is off, teammates do not', () => {
  const { g, a } = game({ friendlyFire: false }, { blocks: [slab(0, 36)] })
  const c = g.add('c', 'Craig', a.team, a.model)
  const q = first(g, { owner: c.id, team: a.team, x: 0, z: 22, yaw: Math.PI })
  assert.equal(observe(g, a).incoming.length, 0)
  q.owner = a.id
  assert.ok(threatened(a, observe(g, a), 0.1, g))
})

test('silent and out-of-bounds radar trails expose no geometry or lock and cannot affect the forecast', () => {
  const { a, b, g } = game({ difficulty: 'ace' })
  equip(g, b, 'invisible-bullet')
  const q = first(g, { x: 0, z: 34, yaw: 0 })
  for (const field of ['speed', 'radius', 'bounces', 'pitch', 'maxLife', 'gateCd', 'life']) {
    Object.defineProperty(q, field, {
      get() {
        throw Error('Accessed hidden ' + field)
      },
    })
  }
  Object.defineProperty(b, 'lock', {
    get() {
      throw Error('Read enemy lock')
    },
  })
  assert.equal(observe(g, a).incoming.length, 0)
  q.flag = ''
  q.z = 235
  assert.equal(observe(g, a).incoming.length, 0)
  a.jam = 1
  q.z = 32
  assert.equal(observe(g, a).incoming.length, 0)
})

test('projected banks obey opt-out, penetration, mirror, phase and the guided arming interval', () => {
  const { g, a, b } = game({ ricochet: false }, { blocks: [{ ...slab(0, 36), reflect: true }] })
  const q = first(g, { x: 0, z: 22, y: 1.57, yaw: Math.PI })
  const risk = () => closestThreat(a, observe(g, a), 0, g)
  assert.equal(q.bounces, 0)
  assert.equal(risk()?.banks, 1)
  q.flag = 'guided-missile'
  assert.equal(risk(), undefined)
  q.flag = 'super-bullet'
  assert.equal(risk(), undefined)
  q.flag = ''
  q.zoned = true
  assert.equal(risk(), undefined)
  a.zoned = true
  assert.equal(risk(), undefined)
  q.zoned = a.zoned = false
  q.flag = 'guided-missile'
  q.yaw = 0
  q.z = 32
  assert.equal(risk(), undefined)
  q.life -= 0.55
  Object.defineProperty(b, 'lock', {
    get() {
      throw Error('Read hidden lock')
    },
  })
  assert.equal(risk()?.guided, true)
})

test('evasion tests a proposed brake against multiple crossings', () => {
  const { a, g } = game({ difficulty: 'ace' })
  place(a, 0, 0)
  a.vz = -25
  const q = first(g, { x: -35, z: -9, y: 1.57, yaw: Math.PI / 2 })
  const one = closestThreat(a, observe(g, a), 0, g)!
  assert.ok(one && Number.isFinite(one.forward))
  assert.equal(escapeDrive(a, one, true), 0)
  g.frame.shots.push({ ...q, x: -32, z: 0, id: q.id + 1 })
  const two = closestThreat(a, observe(g, a), 0, g)!
  assert.ok(two.stopped < 0.36)
  assert.notEqual(escapeDrive(a, two, true), 0)
})

test('a planned bank around cover satisfies the real host hit test and protects the returning lane', () => {
  const { a, b, g } = game(
    { difficulty: 'ace', mode: 'skirmish' },
    { blocks: [slab(0, 0, 6), slab(18, 0, 2, 58)] },
  )
  place(a, 0, 26)
  place(b, 0, -26, Math.PI)
  const prev = observe(g, a)
  g.frame.tick += 4
  const c = observe(g, a, prev).contacts[0]
  assert.ok(!c.seen && c.samples > 1 && !c.identified)
  assert.equal(trackTarget(a, [c], '', 0.133, ability.ace, g), c)
  const aim = estimateAim(a, c, [], 0.133, ability.ace, g)
  assert.ok(aim.bank && aim.safe && aim.heading > 0)
  a.yaw = aim.heading
  const buttons = neutral()
  lineUp(a, c, [], 0.133, ability.ace, g, buttons, true)
  assert.ok(buttons.fire)
  g.rules.friendlyFire = true
  assert.ok(!estimateAim(a, c, [{ ...c, friend: true, x: 9, z: -13 }], 0.133, ability.ace, g).safe)
  g.rules.friendlyFire = false
  g.combat.fire(a)
  for (let n = 0; n < 60; n++) g.combat.update()
  assert.equal(b.hp, 0)
  assert.equal(a.hp, 1)
  g.rules.ricochet = false
  assert.equal(estimateAim(a, c, [], 0.133, ability.ace, g).safe, false)
})

test('forecasts agree with the match tick by tick on mixed geometry and asymmetric gate pairs', () => {
  let points = 0,
    banks = 0,
    warps = 0,
    vertical = 0
  const random = randomSeed(74891)
  const { g, a, b } = game(
    { difficulty: 'ace' },
    {
      size: [150, 156],
      blocks: [
        slab(0, 64, 120, 2),
        slab(-14, 18, 18, 2, 24),
        { ...slab(26, 0, 19, 2, 62), reflect: true },
        { ...slab(-14, -25, 34, 2), shootThrough: true },
        { ...slab(0, -45, 36, 27), kind: 'ramp', height: 11 },
      ],
      gates: [
        [
          { at: [0, 34], yaw: 0, halfWidth: 11, height: 12 },
          { at: [38, -37], yaw: 90, halfWidth: 12, height: 14 },
        ],
        [
          { at: [40, -37], yaw: 90, halfWidth: 12, height: 14 },
          { at: [-36, 14], yaw: 45 },
        ],
      ],
    },
  )
  for (let i = 0; i < 144; i++) {
    g.frame.shots = []
    b.slots.fill(0)
    b.cooldown = 0
    a.protected = b.protected = 1
    const q = first(g, {
      x: i % 5 ? random() * 16 - 8 : 0,
      z: i % 5 ? random() * 9 : 37,
      y: 1.4 + random() * 4,
      yaw: i % 5 ? random() * Math.PI * 2 : 0,
      pitch: i % 3 ? (random() - 0.5) * 0.24 : 0,
      speed: 75 + random() * 100,
      bounces: i % 9,
      gateCd: 0,
      life: 3.1,
    })
    a.protected = b.protected = 1
    const plan = forecast(g.map, readTrail(q, {}))
    banks += plan.at(-1)?.banks ?? 0
    warps += plan.at(-1)?.warps ?? 0
    if (plan.some((s) => s.vy > 35)) vertical++
    for (let tick = 1; tick <= 190; tick++) {
      g.combat.update()
      const time = tick * DT
      if (!g.frame.shots.length) {
        assert.ok(
          (plan.at(-1)?.end ?? 0) <= time + 1e-6,
          'stopped earlier than forecast at ' + i + ' t=' + time,
        )
        break
      }
      const step = plan.find((s) => s.end > time + 1e-8)
      assert.ok(step, 'missing continuation ' + i + ' ' + tick)
      const elapsed = time - step.start
      const error = Math.hypot(
        q.x - step.from.x - step.vx * elapsed,
        q.y - step.from.y - step.vy * elapsed,
        q.z - step.from.z - step.vz * elapsed,
      )
      assert.ok(error < 1e-6, 'forecast mismatch at trial ' + i + ' tick ' + tick + ' error ' + error)
      points++
    }
  }
  assert.ok(points > 9000 && banks > 90 && warps > 22 && vertical > 0)
})
test('forecast hit or miss and entry time match a stationary driver against mixed trajectories', () => {
  const random = randomSeed(123579)
  const { a, b, g } = game(
    { difficulty: 'ace' },
    {
      size: [128, 134],
      blocks: [slab(0, 43), slab(41, 11, 2, 55, -3)],
    },
  )
  let hits = 0,
    misses = 0
  for (let j = 0; j < 240; j++) {
    g.frame.shots = []
    b.cooldown = 0
    b.slots.fill(0)
    a.hp = 1
    a.protected = 0
    b.protected = 1
    const q = first(g, {
      x: random() * 12 - 6,
      z: 15 + random() * 24,
      yaw: Math.PI + (random() - 0.5) * 0.2,
      y: 1.5,
      pitch: j % 3 === 0 ? (random() - 0.5) * 0.15 : 0,
      speed: 55 + random() * 133,
      bounces: 1,
      life: 1.9,
    })
    a.protected = 0
    b.protected = 1
    const s = observe(g, a)
    const d = closestThreat(a, s, 0, g)
    let tick = 0
    while (g.frame.shots.length && a.hp && tick < 180) {
      g.combat.update()
      tick++
    }
    assert.equal(!!d, !a.hp, 'hit decision ' + j)
    if (d) {
      hits++
      assert.ok(
        Math.abs(Math.ceil(d.eta * HZ) - tick) <= 1,
        'contact time ' + j + ' at ' + tick + ' for ' + q.speed,
      )
    } else misses++
  }
  assert.ok(hits > 30 && misses > 30)
})
