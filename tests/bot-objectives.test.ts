import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockSchema, type Layout, type Rules } from '../src/shared/content.js'
import { HZ, neutral } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'
import { ability, observe } from '../src/server/perception.js'
import { readDriver } from '../src/server/sensors.js'
import { canRelease, estimateAim } from '../src/server/tactics.js'
import { equip, game, place } from './fixture.js'

function route(layout: Partial<Layout>, difficulty: Rules['difficulty'] = 'ace') {
  const { g, a, b } = game(
    { mode: 'capture', difficulty, flags: 'none', jump: false },
    { relay: [0, 0], ...layout },
  )
  g.remove(a.id)
  g.remove(b.id)
  const p = g.addBot('runner', 'Runner', a.team)
  return { g, p }
}

test('a pivot pinned at either end of the hull recovers without a jump', () => {
  for (const difficulty of ['rookie', 'pilot', 'ace', 'neural'] as const) {
    for (const side of [1, -1]) {
      const wall = blockSchema.parse({ at: [0, side * 4], size: [20, 2], height: 12 })
      const { g, p } = route(
        {
          blocks: [wall],
          bases: [
            [0, 60],
            [58, 0],
          ],
        },
        difficulty,
      )
      place(p, 0, 0)
      for (let k = 0; k < 12 * HZ && !p.teamFlag; k++) {
        g.advance()
        assert.equal(p.y, 0)
      }
      assert.equal(p.teamFlag, 'rays', difficulty + ' wall at ' + side)
    }
  }
})

test('a bot can return a dropped home flag from inside its pedestal', () => {
  const { g, p } = route({})
  const own = g.frame.teamFlags[0]
  place(p, 0, 60)
  g.goals.assign(own, p)
  for (let k = 0; k < 6 * HZ && p.teamFlag; k++) g.advance()
  assert.equal(p.teamFlag, '')
  assert.ok(g.frame.events.some((e) => e.kind === 'return' && e.who === p.id))
  assert.equal(g.frame.scores[p.team], 0)
})

test('a defender frees its slot before retrieving its own dropped flag', () => {
  const { g, p } = route({})
  const own = g.frame.teamFlags[0]
  place(p, 0, 12, Math.PI)
  Object.assign(own, { x: 0, z: 30, reset: 25 })
  equip(g, p, 'shield')
  for (let k = 0; k < 6 * HZ; k++) g.advance()
  const events = g.frame.events.filter((e) => e.who === p.id).map((e) => e.kind)
  assert.ok(events.includes('drop') && events.includes('take') && events.includes('return'))
  assert.equal(own.owner, '')
  assert.equal(own.reset, 0)
})

test('a driver above the relay spawn leaves the bridge to collect the baton below', () => {
  const { g, a, b } = game({ map: 'scarwall', mode: 'relay', difficulty: 'ace', flags: 'none' })
  g.remove(a.id)
  g.remove(b.id)
  const runner = g.addBot('runner', 'Runner', a.team)
  const [x, z] = g.map.relay
  place(runner, x, z + 2, 0, g.map.basePlatforms![0].floor)
  for (let tick = 0; tick < 60 * HZ && !runner.teamFlag; tick++) {
    g.advance()
    g.drainEvents()
  }
  assert.equal(runner.teamFlag, '*')
  assert.equal(runner.y, 0)
})

test('a driver stranded on a roof can find a clear edge with jumping disabled', () => {
  const { g, a, b } = game({ map: 'ashfall', mode: 'relay', difficulty: 'ace', flags: 'none', jump: false })
  g.remove(a.id)
  g.remove(b.id)
  const runner = g.addBot('runner', 'Runner', a.team)
  const [x, z] = g.map.relay
  place(runner, x, z, 0, 16)
  for (let tick = 0; tick < 30 * HZ && !runner.teamFlag; tick++) {
    g.advance()
    assert.ok(!g.frame.events.some((e) => e.kind === 'launch'))
    g.drainEvents()
  }
  assert.equal(runner.teamFlag, '*')
  assert.equal(runner.y, 0)
})

function firstDecision({ g, a }: ReturnType<typeof game>) {
  for (let tick = 0; tick < 8; tick++) {
    g.frame.tick = tick
    g.bots.think(a)
  }
  g.frame.tick = 8
  return g.bots.think(a)
}

test('a short shot gets launch speed unless a visible crossing would hit the faster path', () => {
  function shoot(threat: boolean) {
    const match = game({ mode: 'skirmish', difficulty: 'ace' })
    const { g, b } = match
    if (threat) {
      g.combat.fire(b)
      Object.assign(g.frame.shots[0], { x: -22, z: 6, yaw: Math.PI / 2, speed: 100 })
    }
    const action = firstDecision(match)
    assert.ok(action.fire)
    return action.drive
  }
  assert.equal(shoot(false), 1)
  assert.ok(shoot(true) < 0.8)
})

test('a falling target needs enough projected overlap before the driver fires', () => {
  const { g, a } = game({ difficulty: 'neural' })
  const me = readDriver(a, 0)
  const foe = { ...observe(g, a).contacts[0], samples: 3, y: 4.75, vy: -8 }
  const skill = ability.neural
  const aim = () => estimateAim(me, foe, [], skill.delay / HZ, skill, g)
  const early = aim()
  assert.ok(early.safe && !early.closeShot)
  assert.equal(canRelease(early, foe, skill), false)
  foe.y = 3
  assert.equal(canRelease(aim(), foe, skill), true)
})

test('a driver holds aligned automatic fire through a shield at the legal rate', () => {
  const { g, a, b } = game({ mode: 'skirmish', difficulty: 'ace' })
  g.remove(a.id)
  const shooter = g.addBot('gunner', 'Gunner', a.team)
  place(shooter, 0, 12)
  shooter.protected = 0
  equip(g, shooter, 'machine-gun')
  equip(g, b, 'shield')
  const rounds: number[] = []
  for (let tick = 0; tick < HZ && b.hp; tick++) {
    g.advance()
    if (g.frame.events.some((e) => e.kind === 'fire' && e.who === shooter.id)) rounds.push(g.frame.tick)
    g.drainEvents()
  }
  assert.equal(b.losses, 1)
  assert.equal(rounds.length, 4)
  for (let i = 1; i < rounds.length; i++) assert.equal(rounds[i] - rounds[i - 1], HZ / 30)
})

test('automatic fire stops when the target disappears from delayed observations', () => {
  const match = game({ mode: 'skirmish', difficulty: 'ace' })
  const { g, a, b } = match
  equip(g, a, 'machine-gun')
  let input = firstDecision(match)
  assert.ok(input.held)
  g.remove(b.id)
  for (let i = 0; i < ability.ace.delay + ability.ace.cadence; i++) {
    g.frame.tick++
    input = g.bots.think(a)
  }
  assert.ok(!input.fire && !input.held)
})

test('a carrier can jump backwards, turn in flight and land facing home', () => {
  const match = game({ difficulty: 'ace' })
  const { g, a } = match
  place(a, 0, 0)
  g.goals.assign(g.frame.teamFlags[1], a)
  const action = firstDecision(match)
  assert.ok(action.jump && action.drive < 0)
  move(a, action, g)
  for (let k = 0; k < 5 * HZ && !a.grounded; k++) move(a, neutral(), g)
  assert.ok(a.grounded && a.z > 44 && a.z < 53)
  assert.ok(Math.abs(a.yaw) > 2.9)
})

test('carrier jumps respect ceilings, observed opposition and the room jump switch', () => {
  const overhang = blockSchema.parse({ at: [0, 24], floor: 17, height: 5, size: [22, 12] })
  for (const reason of ['overhang', 'hidden', 'disabled']) {
    const match = game(
      { difficulty: 'ace', jump: reason !== 'disabled' },
      { blocks: reason === 'overhang' ? [overhang] : [] },
    )
    const { g, a, b } = match
    place(a, 0, 0)
    if (reason === 'hidden') {
      a.jam = 1
      place(b, 0, 15)
    }
    g.goals.assign(g.frame.teamFlags[1], a)
    assert.equal(firstDecision(match).jump, false, reason)
  }
})
