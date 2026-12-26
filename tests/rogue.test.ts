import assert from 'node:assert/strict'
import { test } from 'node:test'
import { combatReport } from '../src/client/combat-report.js'
import { worldCue } from '../src/client/cues.js'
import { ObserverCamera } from '../src/client/observer.js'
import { quickRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { observe } from '../src/server/perception.js'
import { basePosition } from '../src/shared/layout.js'
import { awaitingSpawn } from '../src/shared/pilots.js'
import { shotTint } from '../src/shared/shots.js'
import { allowsRogues, playableSides, rogue, roguePalette, teamFull } from '../src/shared/teams.js'
import { HZ, allied, paletteFor, position } from '../src/shared/types.js'
import { validateDefinitions, validateRules } from '../src/shared/validate.js'
import { standings, visible } from '../src/shared/vision.js'
import { catalog, equip, game, place, step } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

test('a capture explodes only living defenders and releases flags without combat credit or losses', () => {
  const { g, a, b } = game({ rogues: true, captureWipe: undefined })
  const defender = (id: string, bot = false) =>
    bot ? g.addBot(id, id, b.team, 'exact') : g.add(id, id, b.team, a.model, { selection: 'exact' })
  const shield = defender('shield')
  const bot = defender('bot', true)
  const dead = defender('dead')
  const waiting = g.add('waiting', 'Waiting', b.team, a.model, { selection: 'exact', start: 'wait' })
  const outsider = g.add('other', 'Grey', rogue, a.model, { selection: 'exact' })
  const ally = g.add('friend', 'Friend', a.team, a.model, { selection: 'exact' })
  g.combat.eliminate(dead)
  dead.respawn = 0.5
  dead.queued = true
  place(shield, 15, 20)
  equip(g, shield, 'shield')
  assert.ok(shield.shield && shield.protected)
  g.goals.assign(g.frame.teamFlags[0], b)
  g.goals.assign(g.frame.teamFlags[1], a)
  b.lock = a.id
  ally.lock = b.id
  place(a, ...g.base(a))
  g.drainEvents()
  g.goals.update()
  assert.equal(g.frame.scores[a.team], 1)
  assert.equal(a.points, 1)
  assert.equal(a.kills + a.teamKills + a.assists, 0)
  assert.deepEqual(a.versus, {})
  const blasts = g.frame.events.filter((e) => e.kind === 'blast')
  assert.deepEqual(
    blasts.map((e) => e.who),
    [b.id, shield.id, bot.id],
  )
  for (const e of blasts) {
    const p = g.player(e.who)!
    assert.deepEqual(position(e), position(p))
    assert.equal(e.info, 'capture')
    assert.equal(e.other, undefined)
    assert.equal(worldCue(e, p, p, g, false)?.cue, 'blast')
    assert.equal(p.hp + p.losses, 0)
    assert.equal(p.respawn, g.catalog.physics.respawn)
    assert.equal(p.lock + p.flag + p.teamFlag, '')
  }
  assert.ok(g.frame.pickups.some((p) => p.flag === 'shield' && p.flight?.path === 'drop'))
  assert.equal(g.frame.teamFlags[0].flight?.path, 'drop')
  assert.equal(g.frame.teamFlags[1].owner, '')
  assert.equal(ally.lock, '')
  assert.ok(a.hp && ally.hp && outsider.hp)
  assert.ok(awaitingSpawn(waiting))
  assert.equal(dead.respawn, 0.5)
  assert.ok(dead.queued)
  step(g, g.catalog.physics.respawn * HZ + 1)
  assert.equal(shield.hp, 0)
  assert.ok(bot.hp && dead.hp)
  assert.ok(awaitingSpawn(waiting))
  step(g, 1, shield, { identify: true })
  assert.ok(shield.hp && shield.protected)
})

test('capture blasts survive a busy effect queue and the room can opt out', () => {
  for (const captureWipe of [true, false]) {
    const { g, a, b } = game({ captureWipe, capacity: 40 })
    for (let i = 0; i < 38; i++) g.add('p' + i, 'Test' + i, b.team, a.model, { selection: 'exact' })
    g.goals.assign(g.frame.teamFlags[1], a)
    place(a, ...g.base(a))
    for (let i = 0; i < 256; i++) g.emit('spark', a, a.id)
    g.goals.update()
    assert.equal(g.frame.events.length, 256)
    assert.equal(g.frame.events.filter((e) => e.kind === 'score').length, 1)
    assert.equal(g.frame.events.filter((e) => e.kind === 'blast').length, captureWipe ? 39 : 0)
    assert.equal(g.frame.pilots.filter((p) => p.hp > 0).length, captureWipe ? 1 : 40)
  }
})

test('Free-for-All strips base slots and caps and uses a room-local neutral paint for bots and drivers', () => {
  const rules = validateRules(catalog, { ...catalog.defaults, mode: 'solo', maxPerTeam: 1, rogues: false })
  assert.deepEqual(rules.teams, [])
  assert.deepEqual(playableSides(rules), [rogue])
  assert.equal(rules.maxPerTeam, undefined)
  const g = new Match(catalog, quickRules(catalog, rules.map, 'solo', 0))
  assert.equal(new ObserverCamera().overview(g).team, rogue)
  const a = g.add('human', 'Human', 'kites', 'comet')
  g.fill()
  assert.ok(g.frame.pilots.some((p) => p.bot))
  assert.ok(g.frame.pilots.every((p) => p.team === rogue && Number.isFinite(p.x + p.z)))
  assert.equal(g.base(a), undefined)
  assert.deepEqual(g.frame.scores, {})
  assert.equal(g.catalog.teams[rogue].name, 'Rogue')
  assert.deepEqual(paletteFor(g.catalog, a.team), roguePalette)
  assert.equal(roguePalette.body, '#969696')
  assert.equal(roguePalette.hud, '#ffff00')
  for (const flag of ['', 'laser', 'super-bullet', 'shock-wave'])
    assert.equal(shotTint(g.catalog, a.team, flag), roguePalette.hud)
  assert.equal(catalog.teams[rogue], undefined)
  assert.equal(catalog.palettes[rogue], undefined)
  assert.match(combatReport({ kind: 'identify', who: 'x', ...position(a) }, g, a), /Human \(Rogue\)/)
  step(g, HZ)
  assert.ok(g.frame.pilots.every((p) => Number.isFinite(p.x + p.y + p.z + p.yaw)))
})

test('Rogues are rivals even with friendly fire off, and an individual can win Free-for-All', () => {
  const { g, a, b } = game({ mode: 'solo', goal: 1 })
  assert.equal(a.team, b.team)
  assert.equal(allied(a, b, g.rules.mode), false)
  g.combat.pulse(a, 30)
  assert.equal(a.points, 1)
  assert.equal(a.teamKills, 0)
  assert.equal(b.losses, 1)
  assert.deepEqual(
    standings(g.frame, g).map((s) => s.id),
    [a.id, b.id],
  )
  g.advance()
  assert.equal(g.frame.stage, 'over')
  assert.equal(g.frame.winner, a.id)
})

test('Rogue in a team world has no shared score, team cascade, privileged radar or teammate AI', () => {
  const { g, a, b } = game({ mode: 'skirmish', rogues: true, maxPerTeam: 1 })
  const one = g.add('one', 'One', rogue, a.model)
  const two = g.addBot('two', 'Two', rogue, 'exact')
  const three = g.add('three', 'Three', rogue, a.model, { selection: 'exact' })
  assert.equal(teamFull(g.rules, g.humans, rogue), false)
  assert.ok(teamFull(g.rules, g.humans, a.team))
  assert.equal(allied(one, two, g.rules.mode), false)
  place(one, 12, 8)
  place(two, 12, -8, Math.PI)
  place(three, 45, 0)
  one.protected = two.protected = three.protected = 0
  const sight = observe(g, two)
  assert.equal(sight.teammates, 0)
  assert.ok(sight.contacts.some((p) => p.team === rogue && !p.friend))
  equip(g, one, 'stealth')
  assert.equal(visible(two, one, g, 'radar'), false)
  g.combat.pulse(one, 1, two, { damage: 1, teamCascade: true })
  assert.equal(two.hp, 0)
  assert.ok(three.hp && one.hp)
  assert.equal(one.kills, 1)
  assert.equal(one.points, 1)
  assert.equal(one.teamKills, 0)
  g.combat.pulse(b, 1, three)
  assert.equal(g.frame.scores[b.team], 1)
  assert.equal(g.frame.scores[rogue], undefined)
  assert.ok(standings(g.frame, g).every((entry) => entry.team !== rogue))
})

test('Rogues can carry power flags and the crown but cannot take, steal or deliver team objectives', () => {
  for (const mode of ['capture', 'relay', 'crown'] as const) {
    const { g, a } = game({ mode, rogues: true })
    const guest = g.add('g', 'Guest', rogue, a.model, { selection: 'exact' })
    const teamFlag = g.frame.teamFlags[0]
    place(guest, ...teamFlag.home)
    g.goals.update()
    if (mode === 'crown') {
      assert.equal(teamFlag.owner, guest.id)
      continue
    }
    assert.equal(teamFlag.owner, '')
    g.goals.assign(teamFlag, guest)
    assert.equal(teamFlag.owner, '')
    g.goals.assign(teamFlag, a)
    assert.equal(g.goals.transfer(a, guest), false)
    equip(g, guest, 'thief')
    g.combat.pulse(guest, 1, a, { effect: 'steal', damage: 0 })
    assert.equal(guest.flag, 'thief')
    assert.equal(teamFlag.owner, a.id)
    assert.equal(guest.teamFlag, '')
  }
})

test('hosts cannot accidentally create a real Rogue team or lose regular team requirements', () => {
  const defaults = catalog.defaults
  assert.equal(allowsRogues(defaults), false)
  assert.equal(defaults.captureWipe, true)
  assert.throws(() => validateRules(catalog, { ...defaults, teams: [] }), /two teams/)
  assert.throws(() => validateRules(catalog, { ...defaults, teams: ['kites', rogue] }), /own a base/)
  assert.throws(
    () =>
      validateRules(catalog, {
        ...defaults,
        teams: ['kites', 'rays'],
        teamDesigns: [{ palette: 'coral', name: 'ROGUE' }, { palette: 'cobalt' }],
      }),
    /reserved/,
  )
  assert.throws(
    () => validateDefinitions({ ...catalog, palettes: { ...catalog.palettes, rogue: roguePalette } }),
    /reserved/,
  )
  const { g } = game()
  assert.throws(() => g.add('x', 'X', rogue, 'comet', { selection: 'exact' }), /Choose a team/)
})

test('public solo joins offer Rogue or observer and mixed rooms validate Rogue seats, chat and capture deaths on the wire', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const ask = { ...pilot, action: 'join', chooseTeam: true } as const
  const ffa = await join({ ...ask, code: 'ROGUE2' })
  assert.equal((await ffa.next('teams')).state.canWatch, true)
  ffa.send({ op: 'lobby', action: { kind: 'team', team: rogue } })
  const welcome = await ffa.next('welcome')
  assert.equal(welcome.rules.mode, 'solo')
  assert.deepEqual(welcome.rules.teams, [])
  assert.equal(welcome.frame.pilots[0].team, rogue)
  assert.ok(awaitingSpawn(welcome.frame.pilots[0]))
  assert.equal((await ffa.spawn(welcome.id)).team, rogue)
  const stock = await join({ ...ask, code: 'WINDCT' })
  assert.equal(allowsRogues((await stock.next('teams')).state.rules), false)
  stock.send({ op: 'lobby', action: { kind: 'team', team: rogue } })
  assert.match((await stock.next('teams')).state.error ?? '', /team/)
  const rules = {
    ...catalog.defaults,
    teams: ['kites', 'rays'],
    rogues: true,
    capacity: 4,
    maxPerTeam: 1,
    fill: 0,
  }
  const hostPeer = await join({ ...pilot, action: 'create', rules })
  const owner = await hostPeer.next('welcome')
  const { code } = owner
  const rival = await join({ ...pilot, action: 'join', code, team: 'rays', name: 'Rival' })
  const rivalHello = await rival.next('welcome')
  await hostPeer.spawn(owner.id)
  await rival.spawn(rivalHello.id)
  const independent = async (name: string) => {
    const peer = await join({ ...ask, code, name })
    await peer.next('teams')
    peer.send({ op: 'lobby', action: { kind: 'team', team: rogue } })
    const { id } = await peer.next('welcome')
    assert.equal((await peer.spawn(id)).team, rogue)
    return peer
  }
  const grey = await independent('Grey')
  const ash = await independent('Ash')
  grey.send({ op: 'chat', team: true, text: 'Secret' })
  await grey.next('notice', (p) => p.lines.some((line) => line.includes('No team chat')))
  assert.ok(!ash.messages.some((p) => p.op === 'chat' && p.text === 'Secret'))
  const match = host.rooms.rooms.get(code)!.match
  const driver = match.player(owner.id)!
  match.goals.assign(match.frame.teamFlags[1], driver)
  Object.assign(driver, basePosition(match.map, 0), { grounded: true })
  match.goals.update()
  const effects = await rival.next('frame', ({ frame }) => frame.events.some((e) => e.info === 'capture'))
  assert.ok(effects.frame.events.some((e) => e.kind === 'blast' && e.who === rivalHello.id))
  assert.equal(effects.frame.pilots.find((p) => p.id === rivalHello.id)?.hp, 0)
  assert.ok(effects.frame.pilots.filter((p) => p.team === rogue).every((p) => p.hp))
})
