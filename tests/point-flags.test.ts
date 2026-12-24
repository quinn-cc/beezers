import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pilotScore } from '../src/shared/pilots.js'
import { decode, encode } from '../src/shared/wire.js'
import { dist } from '../src/shared/geometry.js'
import { HZ, neutral } from '../src/shared/types.js'
import { backstop, game, equip, place, step } from './fixture.js'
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
test('Fifty Fifty rolls only on each enemy kill and replaces the usual point with exactly +20 or -20', (t) => {
  for (const n of [0, 0.49999, 0.5, 0.9999]) {
    const { g, a, b } = game({ mode: 'skirmish' })
    const c = g.add('c', 'Cedar', b.team, b.model, { selection: 'exact' })
    c.protected = 0
    place(c, 0, -32)
    const text: string[][] = []
    g.tell = (id, message) => text.push([id, message])
    equip(g, a, FF)
    const dice = t.mock.method(g, 'random', () => n)
    const result = n < 0.5 ? 20 : -20
    let score = 0
    for (const [i, victim] of [b, c].entries()) {
      g.combat.fire(a)
      assert.equal(dice.mock.callCount(), i)
      assert.equal(text.length, i)
      assert.equal(pilotScore(a), score)
      assert.equal(a.points, score)
      step(g, 30)
      score += result
      assert.equal(a.flag, FF)
      assert.equal(a.kills, i + 1)
      assert.equal(dice.mock.callCount(), i + 1)
      assert.equal(text.length, i + 1)
      assert.deepEqual(text[i], [a.id, n < 0.5 ? won : lost])
      assert.equal(pilotScore(a), score)
      assert.equal(a.points, score)
      assert.equal(pilotScore(victim), -1)
      assert.equal(victim.losses, 1)
      assert.equal(g.frame.scores[a.team], i + 1)
    }
    const packet = decode(encode(g.frame))
    assert.ok(packet.op === 'frame')
    assert.deepEqual(packet.frame.pilots.map(pilotScore), [2 * result, -1, -1])
    assert.ok(!g.frame.reports?.some((line) => line.text.includes(won) || line.text.includes(lost)))
  }
})
test('missing with every FF shot leaves the score unchanged and sends no notices', (t) => {
  const { g, a, b } = game()
  place(b, 55, 0)
  equip(g, a, FF)
  const dice = t.mock.method(g, 'random')
  g.tell = () => assert.fail('A miss must not send a wager notice')
  for (let i = 0; i <= a.slots.length; i++) g.combat.fire(a)
  assert.equal(g.frame.shots.length, a.slots.length)
  step(g, 4 * HZ)
  assert.equal(g.frame.shots.length, 0)
  assert.equal(dice.mock.callCount(), 0)
  assert.equal(a.points, 0)
  assert.equal(pilotScore(a), 0)
})
test('FF ignores nonlethal hits, shields, spawn protection, Avenger, team kills and self hits', () => {
  for (const kind of ['damage', 'shield', 'protected', 'avenger', 'friendly', 'self']) {
    const { g, a, b } = game({ mode: 'skirmish', friendlyFire: true }, kind === 'self' ? backstop : {})
    equip(g, a, FF)
    if (kind === 'damage') b.hp = 2
    if (kind === 'shield' || kind === 'avenger') equip(g, b, kind)
    if (kind === 'protected') b.protected = 2
    if (kind === 'friendly') b.team = a.team
    if (kind === 'self') place(b, 55, 0)
    g.tell = () => assert.fail('Unexpected FF notice for ' + kind)
    g.combat.fire(a)
    step(g, 80)
    assert.equal(a.kills, 0, kind)
    assert.equal(a.scoreAdjustment ?? 0, 0, kind)
    assert.equal(b.scoreAdjustment ?? 0, 0, kind)
    assert.equal(a.losses, Number(kind === 'self' || kind === 'avenger'), kind)
    assert.equal(a.teamKills, Number(kind === 'friendly'), kind)
    assert.equal(b.hp, kind === 'friendly' ? 0 : 1, kind)
    assert.equal(b.kills, Number(kind === 'avenger'), kind)
  }
})
test('an in-flight shot keeps its launch flag for FF scoring', () => {
  for (const startedWithFF of [false, true]) {
    const { g, a, b } = game()
    if (startedWithFF) equip(g, a, FF)
    g.combat.fire(a)
    if (startedWithFF) g.flags.clear(a)
    else equip(g, a, FF)
    step(g, 20)
    assert.equal(a.kills, 1)
    assert.equal(Math.abs(pilotScore(a)), startedWithFF ? 20 : 1)
    assert.equal(pilotScore(b), -1)
  }
})
test('only the player credited with the FF kill receives the private notice', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'create', rules: { ...game().g.catalog.defaults, fill: 0 } })
  const start = await a.next('welcome')
  const b = await join({ ...pilot, action: 'join', code: start.code, name: 'Brook', team: 'rays' })
  const target = await b.next('welcome')
  const watcher = await join({ ...pilot, action: 'watch', code: start.code, name: 'Spectator' })
  await watcher.next('welcome')
  await a.spawn(start.id)
  await b.spawn(target.id)
  const g = host.rooms.rooms.get(start.code)!.match
  const shooter = g.player(start.id)!
  const victim = g.player(target.id)!
  place(shooter, 0, 12)
  place(victim, 0, -12)
  victim.protected = 0
  equip(g, shooter, FF)
  a.send({ op: 'input', seq: 2, ...neutral(), fire: true })
  const result = await a.next('notice', (m) => m.lines.some((s) => s === won || s === lost))
  assert.equal(shooter.kills, 1)
  assert.equal(pilotScore(victim), -1)
  assert.equal(Math.abs(pilotScore(shooter)), 20)
  assert.deepEqual(result.lines, [pilotScore(shooter) === 20 ? won : lost])
  for (const other of [b, watcher]) {
    await other.next('frame', (p) => p.frame.pilots.some((v) => v.id === start.id && v.kills === 1))
    assert.ok(!other.messages.some((p) => p.op === 'notice' && p.lines.some((s) => s === won || s === lost)))
  }
})
