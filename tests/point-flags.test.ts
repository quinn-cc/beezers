import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pilotScore } from '../src/shared/pilots.js'
import { decode, encode } from '../src/shared/wire.js'
import { dist } from '../src/shared/geometry.js'
import { HZ, neutral } from '../src/shared/types.js'
import { game, equip, place, step } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

const FP = 'fifty-point',
  FF = 'fifty-fifty'
const won = 'Congrats, +20 points!',
  lost = 'May the odds be ever in your favor... next time'

test('Fifty Point consumes its only charge on launch and transfers exactly fifty, with one KO', () => {
  for (const mode of ['skirmish', 'capture', 'solo'] as const) {
    for (const avenger of [true, false])
      for (const range of [4, 28]) {
        const { g, a, b } = game({ mode })
        place(b, 0, a.z - range)
        equip(g, a, FP)
        if (avenger) equip(g, b, 'avenger')
        const flag = g.catalog.flags[FP]
        assert.equal(flag.description, 'One shot to make fifty points')
        assert.equal(a.charges, 1)
        g.combat.fire(a)
        assert.equal(a.flag, '')
        assert.equal(a.charges, 0)
        if (range > 4) assert.equal(g.frame.shots[0].flag, FP)
        step(g, 25)
        const [winner, loser] = avenger ? [b, a] : [a, b]
        assert.equal(winner.kills, 1)
        assert.equal(loser.losses, 1)
        assert.equal(pilotScore(winner), 50)
        assert.equal(pilotScore(loser), -50)
        assert.equal(winner.points, 50)
        assert.equal(loser.points, -50)
        if (mode === 'skirmish') assert.equal(g.frame.scores[winner.team], 1)
        if (mode === 'capture') assert.equal(g.frame.scores[winner.team], 0)
        assert.equal(
          g.frame.pickups.some((f) => f.flag === FP),
          false,
        )
        const packet = decode(encode(g.frame))
        assert.ok(packet.op === 'frame')
        assert.deepEqual(packet.frame.pilots.map(pilotScore), avenger ? [-50, 50] : [50, -50])
        g.countdown(1)
        assert.deepEqual(g.frame.pilots.map(pilotScore), [0, 0])
      }
  }
})
test('a blocked or missed FP bolt spends the power, and a refused attempt never consumes it', () => {
  for (const result of ['shield', 'miss', 'invincible']) {
    const { g, a, b } = game()
    equip(g, a, FP)
    if (result === 'shield') equip(g, b, 'shield')
    if (result === 'miss') place(b, 55, 0)
    if (result === 'invincible') b.protected = 2
    a.slots.fill(3)
    a.cooldown = 3
    g.combat.fire(a)
    assert.equal(a.charges, 1)
    a.slots.fill(0)
    a.cooldown = 0
    g.combat.fire(a)
    assert.equal(a.flag, '')
    step(g, 55)
    assert.deepEqual(g.frame.pilots.map(pilotScore), [0, 0])
    assert.equal(a.hp + b.hp, 2)
  }
})
test('the original FP site stays reserved and returns elsewhere after use, even when stolen', () => {
  for (const steal of [false, true]) {
    const { g, a, b } = game({}, { pickups: [{ at: [0, 12], cooldown: 7, pool: [FP] }] })
    step(g, 1)
    assert.equal(a.flag, FP)
    step(g, HZ * 10)
    assert.equal(g.frame.pickups.length, 0)
    if (steal) {
      equip(g, b, 'thief')
      g.combat.fire(b)
      step(g, 15)
      assert.equal(b.flag, FP)
      assert.equal(g.frame.pickups.length, 0)
      b.slots.fill(0)
      b.cooldown = 0
    }
    g.combat.fire(steal ? b : a)
    assert.equal(g.frame.pickups.length, 1)
    const item = g.frame.pickups[0]
    assert.ok(dist(a, item) > 5)
    assert.equal(item.flag, FP)
    assert.equal(item.flight?.path, 'arrive')
    place(a, 70, 70)
    place(b, 80, 80)
    step(g, HZ * 8)
    assert.equal(item.cooldown, 0)
    assert.equal(g.frame.pickups.length, 1)
  }
})
test('Fifty Fifty rolls once per accepted shot, including a miss, and only the shooter gets the wager', (t) => {
  for (const n of [0, 0.49999, 0.5, 0.9999]) {
    const { g, a, b } = game({ mode: 'skirmish' })
    const text: string[][] = []
    g.tell = (id, message) => text.push([id, message])
    equip(g, a, FF)
    const dice = t.mock.method(g, 'random', () => n)
    const result = n < 0.5 ? 20 : -20
    g.combat.fire(a)
    assert.equal(a.flag, FF)
    assert.equal(pilotScore(a), result)
    assert.equal(a.points, result)
    assert.equal(dice.mock.callCount(), 1)
    assert.deepEqual(text, [[a.id, n < 0.5 ? won : lost]])
    step(g, 20)
    assert.equal(a.kills, 1)
    assert.equal(pilotScore(a), result)
    assert.equal(a.points, result)
    assert.equal(pilotScore(b), -1)
    assert.equal(b.losses, 1)
    assert.equal(g.frame.scores[a.team], 1)
    assert.equal(
      g.frame.reports?.some((line) => line.text.includes('points!')),
      false,
    )
    for (let j = 0; j < 3; j++) g.combat.fire(a)
    assert.equal(text.length, 3)
    assert.equal(pilotScore(a), 3 * result)
  }
})
test('FF notices go to the firing socket only, with no broadcast or replay report', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'create', rules: { ...game().g.catalog.defaults, fill: 0 } })
  const start = await a.next('welcome')
  const b = await join({ ...pilot, action: 'join', code: start.code, name: 'Brook' })
  await b.next('welcome')
  const watcher = await join({ ...pilot, action: 'watch', code: start.code, name: 'Spectator' })
  await watcher.next('welcome')
  await a.spawn(start.id)
  const g = host.rooms.rooms.get(start.code)!.match
  const shooter = g.player(start.id)!
  equip(g, shooter, FF)
  const tick = g.frame.tick
  a.send({ op: 'input', seq: 2, ...neutral(), fire: true })
  const result = await a.next('notice', (m) => m.lines.some((s) => s === won || s === lost))
  assert.deepEqual(result.lines, [pilotScore(shooter) === 20 ? won : lost])
  for (const other of [b, watcher]) {
    await other.next('frame', (p) => p.frame.tick > tick + 6)
    assert.ok(!other.messages.some((p) => p.op === 'notice' && p.lines.some((s) => s === won || s === lost)))
  }
})
