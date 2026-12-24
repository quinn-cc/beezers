import assert from 'node:assert/strict'
import { test } from 'node:test'
import { launchPlan, ownTeamGeno } from '../src/shared/launch.js'
import { quickRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { catalog, game, equip, place, step } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

const plugin = { plugins: catalog.maps.apocalypse.plugins }

test('Own Team Geno uses the launch-time flag, one cascade and one announcement per direct knockout', () => {
  const { g, a, b } = game({}, plugin)
  const teammate = g.add('c', 'Cam', b.team, b.model)
  const protectedPilot = g.add('d', 'Dev', b.team, b.model)
  place(teammate, 18, 32)
  place(protectedPilot, 30, 70)
  teammate.protected = 0
  protectedPilot.protected = 2
  const lines: [string, string?][] = []
  g.announce = (...args) => lines.push(args)
  const own = g.frame.teamFlags[0]
  g.goals.assign(own, a)
  assert.equal(a.flag, '')
  assert.equal(own.owner, a.id)
  assert.equal(launchPlan(a, g).mod, g.catalog.flags.genocide.shot)
  g.combat.fire(a)
  assert.equal(g.frame.shots[0].flag, 'genocide')
  g.goals.release(a)
  assert.equal(launchPlan(a, g).flag, '')
  step(g, 19)
  assert.equal(b.hp, 0)
  assert.equal(teammate.hp, 0)
  assert.ok(protectedPilot.hp)
  assert.equal(a.kills, 2)
  assert.deepEqual(lines, [
    ['Watch out! April is packing genocide!', a.team],
    ['OUCH! Brook just got nailed by genocide!'],
  ])
})

test('own flag shots activate on Apocalypse in CTF, transfer with the flag and end on return', () => {
  const rules = quickRules(catalog, 'apocalypse', 'capture', 0)
  const g = new Match(catalog, { ...rules, randomSpawn: false })
  const a = g.add('a', 'April', rules.teams[0], 'comet')
  const b = g.add('b', 'Brook', rules.teams[0], 'comet', { selection: 'exact' })
  const own = g.frame.teamFlags[0]
  place(a, 0, 0)
  g.goals.update()
  place(a, ...own.home, 0, 30)
  g.goals.update()
  assert.ok(ownTeamGeno(a, g))
  assert.ok(g.goals.transfer(a, b))
  assert.equal(launchPlan(a, g).flag, '')
  assert.equal(launchPlan(b, g).flag, 'genocide')
  g.goals.home(own)
  assert.equal(b.teamFlag, '')
  assert.equal(launchPlan(b, g).flag, '')
})

test('enemy flags, normal worlds, other modes and regular Genocide never announce Own Team Geno', () => {
  for (const { g, a } of [game(), game({}, plugin), game({ mode: 'relay' }, plugin)]) {
    g.announce = () => assert.fail('Unexpected Own Team Geno announcement')
    const flag = g.frame.teamFlags.at(g.map.plugins && g.rules.mode === 'capture' ? 1 : 0)!
    g.goals.assign(flag, a)
    assert.equal(launchPlan(a, g).flag, '')
    g.goals.home(flag)
    equip(g, a, 'genocide')
    g.combat.fire(a)
    step(g, 19)
    assert.equal(a.kills, 1)
  }
})

test('Apocalypse sends the grab warning only to enemy drivers and the hit announcement to the room', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const code = 'APOCTF'
  const enter = async (name: string, team: string, watch = false) => {
    const client = await join({ ...pilot, action: watch ? 'watch' : 'join', code, name, team })
    const { id } = await client.next('welcome')
    return { ...client, id }
  }
  const a = await enter('April', 'kites')
  const b = await enter('Brook', 'finches')
  const c = await enter('Cam', 'kites')
  const observer = await enter('Sky', 'kites', true)
  const g = host.rooms.rooms.get(code)!.match
  const shooter = g.player(a.id)!,
    target = g.player(b.id)!
  assert.notEqual(target.team, shooter.team)
  assert.equal(g.player(c.id)!.team, shooter.team)
  // A clear, short flight above the rooftops exercises the actual host
  // without waiting on manual entry or risking a wall in the fixture.
  place(shooter, 0, 12, 0, 120)
  place(target, 0, -12, 0, 120)
  for (const p of [shooter, target]) Object.assign(p, { hp: 1, protected: 0, placement: 1 })
  g.frame.stage = 'play'
  g.goals.assign(
    g.frame.teamFlags.find((f) => f.team === shooter.team)!,
    shooter,
  )
  g.combat.fire(shooter)
  step(g, 19)
  const warning = 'Watch out! April is packing genocide!'
  const hit = 'OUCH! Brook just got nailed by genocide!'
  await b.next('notice', (p) => p.lines.includes(warning))
  for (const client of [a, b, c, observer]) {
    await client.next('notice', (p) => p.lines.includes(hit))
    assert.ok(!client.messages.some((p) => p.op === 'notice' && p.lines.includes(warning)))
  }
})
