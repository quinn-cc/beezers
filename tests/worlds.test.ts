import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as path } from 'node:path'
import { loadLobby } from '../src/server/lobby.js'
import { quickRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { MODES, type Rules } from '../src/shared/content.js'
import { editFlag, flagControls, settingValue } from '../src/shared/flag-settings.js'
import { applyMods, compileMod, verifyMod } from '../src/shared/mods.js'
import { move } from '../src/shared/motion.js'
import { defaultGoal, HZ, neutral } from '../src/shared/types.js'
import { validateRules } from '../src/shared/validate.js'
import { activeCatalog } from '../src/shared/world.js'
import { catalog, equip, game, place, step } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

const mod = (id: string) => compileMod(JSON.parse(readFileSync('content/mods/' + id + '.json', 'utf8')))
const tremors = mod('tremors')
const mirage = mod('mirage')
const { defaults } = catalog

test('every built-in lobby world inherits the server flag defaults, including worlds with mods', () => {
  const { servers } = loadLobby(catalog, 64)
  assert.ok(servers.size)
  for (const { code, rules, catalog: content } of servers.values()) {
    assert.equal(rules.flags, defaults.flags, code)
    assert.deepEqual(rules.flagSettings, defaults.flagSettings, code)
    const match = new Match(content, rules)
    assert.deepEqual({ ...match.catalog.flags }, { ...catalog.flags }, code)
    assert.deepEqual({ ...activeCatalog(content, rules).flags }, { ...catalog.flags }, code)
  }
})

test('the hosting guide examples load and apply world, flag and mod settings', (t) => {
  const root = mkdtempSync(path(tmpdir(), 'beezers-worlds-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const examples = readFileSync('docs/MODS.md', 'utf8').matchAll(/```json\s+([\s\S]*?)```/g)
  const [glide, orchard, trees] = Array.from(examples, ([, json]) => JSON.parse(json))
  cpSync('content/mods', path(root, 'mods'), { recursive: true })
  writeFileSync(path(root, 'mods', 'orchard.json'), JSON.stringify(orchard))
  writeFileSync(path(root, 'lobby.json'), JSON.stringify(glide))
  const first = loadLobby(catalog, 2, root).servers.get('GLIDE2')!
  const club = new Match(first.catalog, first.rules)
  assert.equal(club.map.gravity, 6.5)
  assert.equal(club.catalog.flags.shield.chassis.shield, 3)
  writeFileSync(path(root, 'lobby.json'), JSON.stringify(trees))
  const second = loadLobby(catalog, 2, root).servers.get('TREES2')!
  const orchardClub = new Match(second.catalog, second.rules)
  assert.equal(orchardClub.map.gravity, 7.2)
  assert.equal(orchardClub.rules.minutes, 8)
  assert.equal(orchardClub.rules.modSettings?.tremors.radius, 16)
})

test('every stock world and mode opens without time or score limits', () => {
  for (const id of Object.keys(catalog.maps))
    for (const mode of MODES) {
      const rules = quickRules(catalog, id, mode, defaultGoal(defaults, mode))
      assert.equal(rules.minutes, 0)
      assert.equal(rules.goal, 0)
    }
})

test('native world values stay sparse and local, and live operator changes override them', () => {
  assert.equal(catalog.physics.maxSlope, 30)
  const world = { gravity: 5, speed: 16, slots: 7, manualRestart: false, protection: 0, shotRadius: 1 }
  const rules = validateRules(catalog, { ...defaults, world })
  assert.deepEqual(rules.world, world)
  const g = new Match(catalog, rules)
  const p = g.add('p', 'River', 'kites', 'comet')
  assert.equal(g.map.gravity, 5)
  assert.equal(g.catalog.physics.speed, 16)
  assert.equal(g.catalog.physics.turn, catalog.physics.turn)
  assert.equal(g.catalog.physics.manualRestart, false)
  assert.equal(p.slots.length, 7)
  g.combat.fire(p)
  assert.equal(g.frame.shots[0]?.radius, 1)
  const active = activeCatalog(catalog, rules, {
    rules,
    gravity: 12,
    physics: { ...g.catalog.physics, speed: 20 },
  })
  assert.equal(active.maps[rules.map].gravity, 12)
  assert.equal(active.physics.speed, 20)
  assert.equal(g.map.gravity, 5)
  assert.equal(g.map.blocks, catalog.maps[rules.map].blocks)
  assert.equal(catalog.maps[rules.map].gravity, 9.8)
  assert.equal(catalog.physics.speed, 25)
  for (const bad of [
    { gravity: 0 },
    { maxSlope: -1 },
    { maxSlope: 90.1 },
    { speed: 36 },
    { slots: 2.5 },
    { health: 100 },
    { arbitrary: true },
  ])
    assert.throws(() => validateRules(catalog, { ...defaults, world: bad }))
})

test('world motion and projectile changes are applied by the simulation', () => {
  const { g, a } = game({
    world: { speed: 20, reverse: 0.25, acceleration: 60, turnAcceleration: 6, inheritVertical: true },
  })
  move(a, { ...neutral(), drive: -1, turn: 1 }, g)
  assert.ok(Math.abs(Math.hypot(a.vx, a.vz) - 1) < 1e-6)
  assert.equal(a.spin, 0.1)
  step(g, 6, a, { drive: -1 })
  assert.ok(Math.abs(Math.hypot(a.vx, a.vz) - 5) < 1e-6)
  place(a, 0, 20)
  a.vy = 10
  a.grounded = false
  g.combat.fire(a)
  assert.ok(g.frame.shots[0].pitch > 0)
})

test('Shield hits, Wings flaps and High Speed affect the tank only while that flag is equipped', () => {
  const { g, a, b } = game({
    world: { speed: 16 },
    flagSettings: {
      shield: { chassis: { shield: 2 } },
      wings: { motion: { jumps: 2, gravity: 0.5 } },
      'high-speed': { motion: { speed: 2 } },
      laser: { enabled: false },
    },
  })
  assert.ok(!g.flags.enabled.some((f) => f.id === 'laser'))
  equip(g, a, 'shield')
  for (const remaining of [1, 0]) {
    g.combat.pulse(b, 30)
    assert.equal(a.hp, 1)
    assert.equal(a.shield, remaining)
  }
  assert.equal(a.flag, '')
  equip(g, a, 'high-speed')
  step(g, 1, a, { drive: 1 })
  assert.equal(a.vz, -32)
  equip(g, a, 'wings')
  place(a, 0, 12)
  for (let n = 0; n < 3; n++) {
    assert.ok(move(a, { ...neutral(), jump: true }, g).jump)
    assert.equal(a.jumps, n)
  }
  assert.ok(!move(a, { ...neutral(), jump: true }, g).jump)
  assert.equal(catalog.flags.shield.chassis.shield, 3)
  assert.equal(catalog.flags.wings.motion.jumps, 3)
  assert.equal(catalog.flags['high-speed'].motion.speed, 1.5)
})

test('only fields supported by installed flags can be tuned, including mod flags', () => {
  const flag = { ...catalog.flags.shield, id: 'crystal', code: 'YQ', name: 'Crystal Guard' }
  const pack = compileMod({ ...mirage.pack, flags: [flag] })
  const base = applyMods(catalog, [pack.pack])
  const control = flagControls(flag).find((f) => f.key === 'shield')!
  const patch = editFlag(undefined, control, 2)
  assert.equal(settingValue(patch, control), 2)
  assert.deepEqual(editFlag(patch, control, 3), {})
  const rules = { ...defaults, flagSettings: { crystal: patch } }
  const room = activeCatalog(base, validateRules(base, rules))
  assert.equal(room.flags.crystal.chassis.shield, 2)
  assert.equal(base.flags.crystal.chassis.shield, 3)
  assert.throws(() => validateRules(catalog, rules), /Unknown flag/)
  for (const flagSettings of [
    { shield: { chassis: { shield: 50 } } },
    { shield: { chassis: { ram: 1 } } },
    { shield: { appearance: {} } },
    { shield: { motion: { jumps: 1 } } },
    { 'high-speed': { motion: { speed: 6 } } },
    { 'shock-wave': { shot: { startRadius: 70 } } },
    { wings: { motion: { jumps: 2.5 } } },
    { wings: { enabled: 'yes' } },
  ])
    assert.throws(() => validateRules(catalog, { ...defaults, flagSettings }))
})

test('the verified pack binds settings to approved events and rejects invalid or conflicting declarations', () => {
  const { pack, payload, info } = tremors
  const bytes = new TextEncoder().encode(payload)
  assert.deepEqual(verifyMod(info, bytes).pack, pack)
  const r = pack.settings![0]
  for (const patch of [
    { settings: [r, r] },
    { settings: [{ ...r, min: 1, max: 120 }] },
    { triggers: [{ on: 'jump', effect: 'unknown', cooldown: 3 }] },
    { triggers: [{ on: 'jump', effect: 'pulse', radius: 'missing', cooldown: 3 }] },
    { triggers: [{ on: 'jump', effect: 'pulse', radius: 25, cooldown: 3 }] },
    { triggers: [{ on: 'jump', effect: 'mine', cooldown: 0 }] },
    { triggers: [{ on: 'warp', effect: 'repair', cooldown: 10, minImpact: 2 }] },
    { settings: [{ ...r, id: 'constructor' }] },
  ])
    assert.throws(() => compileMod({ ...pack, ...patch }))
  assert.throws(() => applyMods(catalog, [pack, { ...pack, id: 'rival' }]), /Two triggers/)
  const base = applyMods(catalog, [pack, mirage.pack])
  for (const modSettings of [
    { tremors: { radius: 25 } },
    { tremors: { radius: false } },
    { tremors: { arbitrary: 3 } },
    { mirage: { boost: 1 } },
    { missing: {} },
  ])
    assert.throws(() => validateRules(base, { ...defaults, modSettings }))
})

function custom(modSettings: Rules['modSettings']) {
  const base = applyMods(catalog, [tremors.pack, mirage.pack])
  const rules = validateRules(base, { ...defaults, modSettings, teams: ['kites', 'rays'], fill: 0 })
  const empty = game({}, { pickups: [{ at: [30, 0], cooldown: 10 }] }).g.map
  const g = new Match({ ...base, maps: { ...base.maps, windward: empty } }, rules)
  const a = g.add('a', 'A', 'kites', 'comet'),
    b = g.add('b', 'B', 'rays', 'comet')
  a.protected = b.protected = 0
  place(a, 0, 0)
  place(b, 0, 10)
  g.drainEvents()
  return { g, a, b }
}

test('Tremors checks actual landing speed, range and pilot cooldown before damaging rivals', () => {
  const { g, a, b } = custom({ tremors: { radius: 9, impact: 15, recharge: 1 } })
  function land(speed: number) {
    Object.assign(a, { grounded: false, vy: -speed, y: 0.05 })
    g.advance()
    const wave = g.frame.events.find((e) => e.kind === 'wave')
    g.drainEvents()
    return wave
  }
  assert.equal(land(8), undefined)
  assert.equal(land(20)?.value, 9)
  assert.equal(b.hp, 1)
  place(b, 0, 7)
  assert.equal(land(20), undefined)
  assert.equal(b.hp, 1)
  step(g, HZ)
  assert.equal(land(20)?.value, 9)
  assert.equal(b.hp, 0)
  assert.equal(a.kills, 1)
})

test('Mirage creates a short-lived decoy on pickup with a separate, optional speed burst', () => {
  for (const boost of [false, true]) {
    const { g, a } = custom({ mirage: { lifetime: 1, boost, duration: 2 } })
    g.frame.pickups[0].flag = 'high-speed'
    place(a, 30, 0)
    g.advance()
    assert.equal(a.flag, 'high-speed')
    assert.equal(g.frame.echoes[0].owner, a.id)
    assert.equal(a.surge, boost ? 2 : 0)
    step(g, HZ)
    assert.equal(g.frame.echoes.length, 0)
  }
})

test('creation verifies settings against the requested digests and publishes them to every peer', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const request = {
    ...pilot,
    action: 'create' as const,
    mods: [tremors.info.sha256],
    rules: {
      ...defaults,
      fill: 0,
      world: { gravity: 6.75, speed: 19, maxSlope: 24.5 },
      flagSettings: { shield: { chassis: { shield: 2 } } },
      modSettings: { tremors: { radius: 20 } },
    },
  }
  for (const invalid of [
    { ...request, mods: [] },
    { ...request, rules: { ...request.rules, modSettings: { tremors: { radius: 2000 } } } },
    { ...request, rules: { ...request.rules, world: { gravity: -1 } } },
    { ...request, rules: { ...request.rules, flagSettings: { shield: { motion: { speed: 3 } } } } },
  ]) {
    const peer = await join(invalid)
    assert.ok((await peer.next('error')).message)
    assert.equal(host.rooms.rooms.size, 0)
  }
  const peer = await join(request)
  const first = await peer.next('welcome')
  assert.equal(first.settings?.gravity, 6.75)
  assert.equal(first.settings?.physics.speed, 19)
  assert.equal(first.settings?.physics.maxSlope, 24.5)
  assert.equal(host.rooms.lookup(first.code)?.world.gravity, 6.75)
  assert.equal(host.rooms.rooms.get(first.code)?.match.catalog.flags.shield.chassis.shield, 2)
  const watcher = await join({ ...pilot, action: 'watch', mods: request.mods, code: first.code })
  const second = await watcher.next('welcome')
  assert.deepEqual(first.rules, second.rules)
  assert.deepEqual(second.rules.modSettings, request.rules.modSettings)
  const client = activeCatalog(applyMods(catalog, [tremors.pack]), second.rules, second.settings)
  assert.equal(client.flags.shield.chassis.shield, 2)
  assert.equal(client.maps[second.rules.map].gravity, 6.75)
  assert.equal(client.physics.maxSlope, 24.5)
  const { control } = host.rooms.rooms.get(first.code)!
  control.variables.prepare('_tankSpeed', '23')()
  control.variables.prepare('_gravity', '-4')()
  control.variables.prepare('_maxSlope', '45')()
  control.variables.prepare('_inheritVertical', 'on')()
  assert.equal((await watcher.next('settings')).rules.world?.speed, 23)
  assert.equal((await watcher.next('settings')).rules.world?.gravity, 4)
  assert.equal((await watcher.next('settings')).physics.maxSlope, 45)
  const changed = await watcher.next('settings')
  assert.deepEqual(changed.rules.world, { gravity: 4, speed: 23, maxSlope: 45, inheritVertical: true })
  assert.deepEqual(host.rooms.lookup(first.code)?.rules.world, changed.rules.world)
  control.variables.prepare('*')()
  const restored = await watcher.next('settings')
  assert.equal(restored.physics.maxSlope, 24.5)
  assert.deepEqual(restored.rules.world, request.rules.world)
  assert.deepEqual(host.rooms.lookup(first.code)?.rules.world, request.rules.world)
})

test('large world definitions can join while gameplay messages retain the smaller size limit', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const flagSettings = Object.fromEntries(
    Object.values(catalog.flags).map(({ id }) => [
      id,
      { enabled: true, duration: 12.12345, charges: 40, release: { grabs: 20, height: 25.777 } },
    ]),
  )
  const rules = { ...defaults, fill: 0, flagSettings, world: { ...catalog.physics, gravity: 7.5 } }
  const packet = { ...pilot, action: 'create' as const, rules }
  assert.ok(Buffer.byteLength(JSON.stringify(packet)) > 4096)
  const owner = await join(packet)
  const welcome = await owner.next('welcome')
  assert.deepEqual(welcome.rules.flagSettings, flagSettings)
  const closed = once(owner.socket, 'close')
  owner.socket.send(' '.repeat(4096) + JSON.stringify({ op: 'ping', time: 1 }))
  assert.equal((await closed)[0], 1008)
})

test('private rooms retain the host-configured observer quota', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const owner = await join({ ...pilot, action: 'create', rules: { ...defaults, fill: 0 } })
  const { code } = await owner.next('welcome')
  const watch = () => join({ ...pilot, code, action: 'watch' })
  const viewers = await Promise.all(Array.from({ length: host.rooms.limits.observers }, watch))
  await Promise.all(viewers.map((peer) => peer.next('welcome')))
  const full = await watch()
  assert.match((await full.next('error')).message, /No observer slots/)
  assert.equal(host.rooms.lookup(code)?.viewers, viewers.length)
  assert.equal(host.rooms.lookup(code)?.humans, 1)
})

test('all full public worlds still admit observers beyond the private quota', async (t) => {
  const { host, join } = await setup(undefined, { trackFrames: false })
  t.after(() => host.close())
  for (const [code, cap] of [
    ['WINDCT', 10],
    ['LUNAR2', 20],
    ['ROGUE2', undefined],
    ['APOCTF', 20],
  ] as const) {
    const info = host.rooms.lookup(code)!
    assert.equal(info.rules.capacity, 40)
    assert.equal(info.rules.maxPerTeam, cap)
    assert.equal(info.rules.teams.length, cap ? 40 / cap : 0)
    const request = { ...pilot, code, mods: info.mods.map((m) => m.sha256), action: 'join' as const }
    const drivers = await Promise.all(
      Array.from({ length: 40 }, (_, i) => join({ ...request, name: 'Driver' + i })),
    )
    await Promise.all(drivers.map((peer) => peer.next('welcome')))
    const full = await join(request)
    assert.match((await full.next('error')).message, /full/)
    const room = host.rooms.rooms.get(code)!
    if (code === 'ROGUE2') assert.ok(room.match.humans.every((p) => p.team === 'rogue'))
    for (const team of info.rules.teams)
      assert.equal(room.match.humans.filter((p) => p.team === team).length, cap)
    const observers = await Promise.all(
      Array.from({ length: 10 }, () => join({ ...request, action: 'watch' })),
    )
    await Promise.all(observers.map((peer) => peer.next('welcome')))
    assert.equal(room.info().viewers, 10)
    assert.equal(room.info().humans, 40)
    assert.equal(room.info().bots, 0)
  }
})
