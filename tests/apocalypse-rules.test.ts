import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { capturePoints } from '../src/server/capture-rules.js'
import { SavedScores } from '../src/server/saved-scores.js'
import { pilotScore } from '../src/shared/pilots.js'
import { HZ, type Pilot } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { catalog, equip, game, place, step } from './fixture.js'
import { accountFixture, password } from './account-fixture.js'
import { pilot, setup } from './network-fixture.js'

const plugins = catalog.maps.apocalypse.plugins
const duel = () => game({ mode: 'capture', captureWipe: false }, { plugins })

test('Apocalypse resets power flags on hostile shot kills for 1v1 and only the larger side in 2v1', () => {
  for (const [red, green, reset] of [
    [1, 1, true],
    [1, 2, false],
    [2, 1, true],
    [2, 2, false],
    [3, 1, false],
  ] as const) {
    for (const reverse of [false, true]) {
      const { g, a, b } = duel()
      const [shooter, victim] = reverse ? [b, a] : [a, b]
      const messages: string[] = []
      g.tell = (id, line) => {
        assert.equal(id, shooter.id)
        messages.push(line)
      }
      for (const [driver, total] of [
        [shooter, red],
        [victim, green],
      ] as const) {
        for (let i = 1; i < total; i++) {
          const id = driver.id + i
          const extra = g.add(id, id, driver.team, driver.model, { selection: 'exact' })
          place(extra, 50, i * 8)
        }
      }
      equip(g, shooter, 'laser')
      const length = g.frame.pickups.length
      g.combat.fire(shooter)
      step(g, 19)
      assert.equal(victim.hp, 0)
      assert.equal(shooter.flag, reset ? '' : 'laser')
      assert.equal(g.frame.pickups.length, length, 'No copy drops at the shooter')
      assert.equal(messages.length, Number(reset))
      if (reset) assert.match(messages[0], new RegExp(red + 'v1.*Laser'))
    }
  }
})

test('a duel resets a collected flag without leaving a duplicate at the shooter', () => {
  const { g, a, b } = game(
    { mode: 'capture' },
    {
      plugins,
      balancedPickups: true,
      respawnSpread: 'world',
      pickups: [{ at: [12, 0], cooldown: 5, pool: ['laser'] }],
    },
  )
  const pad = g.frame.pickups[0]
  const original = [pad.x, pad.z]
  place(a, pad.x, pad.z, 0, pad.y)
  step(g, 1)
  assert.equal(a.flag, 'laser')
  place(a, 0, 12)
  g.combat.fire(a)
  step(g, 20)
  assert.equal(b.hp, 0)
  assert.equal(a.flag, '')
  assert.deepEqual(g.frame.pickups, [pad])
  assert.equal(pad.flag, 'laser')
  assert.ok(pad.cooldown > 0)
  assert.notDeepEqual([pad.x, pad.z], original)
  assert.equal(pad.flight?.path, 'arrive')
})

test('a lethal Dimension Door against a zoned opponent also counts as a duel shot', () => {
  const { g, a, b } = duel()
  equip(g, a, 'dimension-door')
  equip(g, b, 'phantom-zone')
  b.zoned = true
  g.combat.use(a)
  step(g, 10)
  assert.equal(b.hp, 0)
  assert.equal(a.flag, '')
  assert.equal(a.door, undefined)
})

test('misses, blocks, friendly fire, reversals and nonlethal hits do not trigger a duel reset', () => {
  for (const kind of ['miss', 'block', 'protected', 'friendly', 'reversal', 'nonlethal']) {
    const { g, a, b } = game({ mode: 'capture', friendlyFire: true }, { plugins })
    if (kind === 'miss') place(b, 55, 0)
    if (kind === 'block') equip(g, b, 'shield')
    if (kind === 'reversal') equip(g, b, 'avenger')
    if (kind === 'nonlethal') b.hp = 2
    if (kind === 'friendly') b.team = a.team
    if (kind === 'protected') b.protected = 2
    equip(g, a, 'high-speed')
    g.tell = () => assert.fail(kind)
    g.combat.fire(a)
    step(g, 19)
    assert.equal(a.kills, 0)
    if (kind === 'reversal') assert.equal(b.flag, 'avenger')
    else assert.equal(a.flag, 'high-speed')
  }
})

test('team objectives survive shot kills, including Own Team Geno, and other worlds and modes retain powers', () => {
  for (const i of [0, 1]) {
    const { g, a, b } = duel()
    const flag = g.frame.teamFlags[i]
    g.goals.assign(flag, a)
    g.combat.fire(a)
    step(g, 20)
    assert.equal(b.hp, 0)
    assert.equal(flag.owner, a.id)
  }
  for (const { g, a, b } of [game(), game({ mode: 'skirmish' }, { plugins })]) {
    equip(g, a, 'laser')
    g.combat.fire(a)
    step(g, 19)
    assert.equal(b.hp, 0)
    assert.equal(a.flag, 'laser')
  }
})

test('MyBZFlag CTF Overseer rewards outnumbered captures and penalizes unfair ones', () => {
  for (const [attackers, defenders, points] of [
    [1, 1, 3],
    [1, 2, 14],
    [2, 1, -5],
    [4, 3, 1],
    [3, 2, -5],
    [5, 2, -15],
    [20, 20, 60],
    [1, 0, 0],
  ])
    assert.equal(capturePoints({ attackers, defenders }), points)
})

test('a capture changes the scoreboard once, keeps KO and team counts distinct and warns about an unfair cap', () => {
  for (const [side, delta] of [
    ['none', 3],
    ['attack', -5],
    ['defense', 14],
    ['empty', 0],
  ] as const) {
    const { g, a, b } = duel()
    if (side === 'empty') g.remove(b.id)
    if (side === 'attack' || side === 'defense')
      g.add('c', 'Cam', side === 'attack' ? a.team : b.team, a.model, { selection: 'exact', start: 'wait' })
    const lines: string[] = [],
      warnings: string[] = []
    g.announce = (line) => lines.push(line)
    g.tell = (id, line) => {
      assert.equal(id, a.id)
      warnings.push(line)
    }
    const [home, flag] = g.frame.teamFlags
    g.goals.assign(flag, a)
    assert.equal(warnings.length, Number(delta <= 0))
    if (delta < 0) assert.match(warnings[0], /2v1.*5 points/)
    place(a, ...home.home)
    a.scoreAdjustment = 9
    g.goals.update()
    g.goals.update()
    assert.equal(pilotScore(a), 9 + delta)
    assert.equal(a.kills, 0)
    assert.equal(a.losses, 0)
    assert.equal(a.points, 1)
    assert.equal(g.frame.scores[a.team], 1)
    assert.equal(g.frame.captures?.[a.team][b.team], 1)
    assert.equal(lines.length, 1)
    assert.ok(lines[0].includes(delta === 0 ? 'no defenders' : (delta > 0 ? '+' : '') + delta))
    const decoded = decode(encode(g.frame))
    assert.ok(decoded.op === 'frame')
    assert.equal(pilotScore(decoded.frame.pilots[0]), 9 + delta)
  }
})

test('leaving before a fair cap cannot steal the bonus within ten seconds, and a fresh grab has no stale credit', () => {
  for (const kind of ['immediate', 'late', 'new']) {
    const { g, a, b } = duel()
    const [home, flag] = g.frame.teamFlags
    g.goals.assign(flag, a)
    g.remove(b.id)
    g.frame.tick += kind === 'late' ? HZ * 10 : HZ * 10 - 1
    if (kind === 'new') g.goals.assign(flag, a)
    place(a, ...home.home)
    g.goals.update()
    assert.equal(pilotScore(a), kind === 'immediate' ? 3 : 0)
    assert.equal(g.frame.scores[a.team], 1)
  }
})

test('the capture grace period follows each departure and never extends the previous bonus', () => {
  for (const [seconds, points] of [
    [9, 14],
    [10, 3],
    [14, 3],
    [15, 0],
  ]) {
    const { g, a, b } = duel()
    g.add('c', 'Cam', b.team, b.model, { selection: 'exact', start: 'wait' })
    const [home, flag] = g.frame.teamFlags
    g.goals.assign(flag, a)
    g.remove('c')
    g.frame.tick += 5 * HZ
    g.remove(b.id)
    g.frame.tick += (seconds - 5) * HZ
    place(a, ...home.home)
    g.goals.update()
    assert.equal(pilotScore(a), points)
  }
})

test('score history expires at ten minutes, respects account and round boundaries, and is single use', () => {
  const { g, a, b } = duel()
  const saved = (g.savedScores = new SavedScores())
  a.name = 'Fox Tail'
  a.losses = 5
  const fresh = (): Pilot => ({ ...b, name: '  FOX   tail  ' })
  const start = 2000
  saved.save(a, 'account', start)
  const other = fresh()
  assert.equal(saved.restore(other, undefined, start + 5), false)
  assert.equal(saved.restore(other, 'different', start + 6), false)
  assert.equal(saved.restore(other, 'account', start + 599999), true)
  assert.equal(pilotScore(other), -5)
  assert.equal(saved.restore(fresh(), 'account', start + 599999), false)
  saved.save(a, undefined, start)
  assert.equal(saved.restore(fresh(), undefined, start + 600000), false)
  saved.save(a, undefined, start)
  g.countdown(3)
  assert.equal(saved.restore(fresh(), undefined, start + 10), false)
  saved.save(a, undefined, start)
  saved.expire(start + 600000)
  assert.equal(saved.restore(fresh(), undefined, start + 10), false)
})

test('public Apocalypse announces transitions and restores by username through observers and an empty room', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const code = 'APOCTF'
  const enter = async (name: string, team = 'kites', watch = false) => {
    const c = await join({ ...pilot, code, name, team, action: watch ? 'watch' : 'join' })
    const { id, frame } = await c.next('welcome')
    return { ...c, id, frame }
  }
  const leave = async (c: Awaited<ReturnType<typeof enter>>) => {
    const closed = once(c.socket, 'close')
    c.socket.close()
    await closed
  }
  const a = await enter('April')
  const b = await enter('Brook', 'finches')
  for (const c of [a, b]) await c.next('notice', (p) => p.lines.some((l) => l.includes('1v1')))
  const observer = await enter('Sky', 'kites', true)
  await observer.next('notice', (p) => p.lines.some((l) => l.includes('1v1')))
  const c = await enter('Cam')
  for (const client of [a, b, c, observer])
    await client.next('notice', (p) => p.lines.some((l) => /2v1.*Red Team/.test(l)))
  const d = await enter('Drew', 'finches')
  await a.next('notice', (p) => p.lines.some((l) => /Normal mode/.test(l)))
  const m = host.rooms.rooms.get(code)!.match
  const totals = { kills: 7, losses: 2, teamKills: 1, assists: 3, points: 2, scoreAdjustment: 14 }
  Object.assign(m.player(a.id)!, totals)
  await leave(a)
  await b.next('notice', (p) => p.lines.some((l) => /2v1.*Green Team/.test(l)))
  const spectate = await enter('April', 'kites', true)
  await leave(spectate)
  for (const client of [b, c, d, observer]) await leave(client)
  assert.equal(host.rooms.rooms.has(code), false)
  const other = await join({ ...pilot, code: 'WINDCT', action: 'join', name: 'April' })
  const elsewhere = await other.next('welcome')
  assert.equal(pilotScore(elsewhere.frame.pilots.find((p) => p.id === elsewhere.id)!), 0)
  const back = await enter('april', 'finches')
  const p = back.frame.pilots.find((p) => p.id === back.id)!
  for (const [key, n] of Object.entries(totals)) assert.equal(p[key as keyof typeof totals], n)
  assert.equal(pilotScore(p), 18)
  assert.deepEqual(p.versus, {})
  assert.equal(p.flag, '')
  assert.notEqual(p.id, a.id)
  await back.next('notice', (q) => q.lines.some((l) => /score was restored to 18/.test(l)))
  const keeper = await enter('Keeper')
  await leave(back)
  host.rooms.rooms.get(code)!.match.countdown(0)
  const again = await enter('April', 'finches')
  assert.equal(pilotScore(again.frame.pilots.find((p) => p.id === again.id)!), 0)
  await leave(again)
  await leave(keeper)
})

test('a late departure is scored using the previous lineup on public Apocalypse', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const code = 'APOCTF'
  const enter = async (name: string, team: string) => {
    const c = await join({ ...pilot, code, name, team, action: 'join' })
    const { id } = await c.next('welcome')
    return { ...c, id }
  }
  const a = await enter('April', 'kites')
  const b = await enter('Brook', 'finches')
  const g = host.rooms.rooms.get(code)!.match
  const carrier = g.player(a.id)!
  const [home, flag] = g.frame.teamFlags
  carrier.hp = 1
  g.goals.assign(flag, carrier)
  const closed = once(b.socket, 'close')
  b.socket.close()
  await closed
  await a.next('notice', (q) => q.lines.some((l) => l.includes('Normal mode')))
  place(carrier, ...home.home, 0, home.y)
  g.goals.update()
  await a.next('notice', (q) =>
    q.lines.some((l) => l.includes('before the teams changed') && l.includes('+3')),
  )
  assert.equal(pilotScore(carrier), 3)
  assert.equal(g.frame.scores[carrier.team], 1)
})

test('only the signed-in pilot can resume a registered score, even from a different session', async (t) => {
  const { host, join, register, call } = await accountFixture()
  t.after(() => host.close())
  const cookie = await register('Robin')
  const request = { ...pilot, code: 'APOCTF', action: 'join' as const, name: 'Robin' }
  const first = await join(request, cookie)
  const { id } = await first.next('welcome')
  const m = host.rooms.rooms.get(request.code)!.match
  m.player(id)!.scoreAdjustment = -5
  const closed = once(first.socket, 'close')
  first.socket.close()
  await closed
  const guest = await join(request)
  await guest.next('error')
  const signed = await call('login', { login: 'Robin', password })
  assert.equal(signed.status, 200)
  assert.notEqual(signed.cookie, cookie)
  const next = await join({ ...request, name: 'Alias' }, signed.cookie)
  const back = await next.next('welcome')
  const driver = back.frame.pilots.find((p) => p.id === back.id)!
  assert.equal(driver.name, 'Robin')
  assert.equal(pilotScore(driver), -5)
})

test('standalone hosts disambiguate guests whose names share the same score key', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const request = { ...pilot, code: 'APOCTF', action: 'join' as const }
  const a = await join({ ...request, name: 'Fox Tail' })
  await a.next('welcome')
  const b = await join({ ...request, name: 'FOX  TAIL' })
  const { id, frame } = await b.next('welcome')
  assert.equal(frame.pilots.find((p) => p.id === id)?.name, 'FOX  TAIL 2')
})
