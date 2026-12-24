import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, equip, game, place, step } from './fixture.js'
import { blockSchema, flagSchema, type Block } from '../src/shared/content.js'
import { defineFlag } from '../src/shared/blueprints.js'
import { aperture } from '../src/shared/door.js'
import { dist } from '../src/shared/geometry.js'
import { sceneTeam, radarTeam, shotOrigin } from '../src/shared/vision.js'
import { shotTint, cascadeTicks, flight } from '../src/shared/shots.js'
import { decode, encode } from '../src/shared/wire.js'
import { paletteFor, position, HZ } from '../src/shared/types.js'
import { hullClear, outline } from '../src/shared/hull.js'
import { extents } from '../src/shared/motion.js'
import { observe } from '../src/server/perception.js'
import { cueFor, worldCue } from '../src/client/cues.js'

const near = (x: number, y: number, e = 1e-6) => assert.ok(Math.abs(x - y) < e, x + ' vs ' + y)

test('each disguise changes only its own channels, for every opponent, never the shots', () => {
  const { a, b, g } = game()
  const c = { ...a, id: 'c', team: 'finches' }
  for (const [id, world, radar] of [
    ['masquerade', true, false],
    ['incognito', false, true],
    ['imposter', true, true],
  ] as const) {
    equip(g, b, id)
    for (const viewer of [a, c, b]) {
      assert.equal(sceneTeam(viewer, b, catalog), world ? viewer.team : b.team)
      assert.equal(radarTeam(viewer, b, catalog), radar ? viewer.team : b.team)
      const seer = { ...viewer, flag: 'seer' }
      assert.equal(sceneTeam(seer, b, catalog), b.team)
      assert.equal(radarTeam(seer, b, catalog), b.team)
    }
    assert.equal(observe(g, a).contacts[0]?.friend, world && radar)
    a.yaw = Math.PI
    assert.equal(observe(g, a).contacts[0]?.friend, radar)
    a.yaw = 0
    g.combat.fire(b)
    const q = g.frame.shots.at(-1)!
    assert.equal(q.team, b.team)
    assert.equal(shotTint(catalog, q.team, q.flag), paletteFor(catalog, b.team).hud)
  }
  step(g, 18)
  assert.equal(a.hp, 0)
  assert.equal(b.kills, 1)
})
test('Use locks missiles and Identify never changes or clears that lock', () => {
  const { a, b, g } = game()
  g.combat.use(a)
  assert.equal(g.frame.events.length, 0)
  equip(g, a, 'guided-missile')
  g.combat.identify(a)
  assert.equal(a.lock, '')
  step(g, 1, a, { use: true })
  assert.equal(a.lock, b.id)
  a.yaw = Math.PI
  step(g, 1, a, { identify: true })
  assert.equal(a.lock, b.id)
  assert.equal(g.frame.events.at(-1)?.other, undefined)
  g.combat.use(a)
  assert.equal(a.lock, '')
})
test('vertical inheritance preserves horizontal speed, origin and range on climbs and descents', () => {
  for (const velocity of [-17, 0, 13]) {
    const { a, g } = game()
    place(a, 0, 0, 0, 24)
    a.grounded = false
    a.vx = 3
    a.vy = velocity
    a.vz = -8
    equip(g, a, 'vertical-velocity')
    const { tip } = shotOrigin(a, g)
    g.combat.fire(a)
    const q = g.frame.shots[0]
    near(q.y, tip.y)
    near(q.speed * Math.sin(q.pitch), velocity)
    near(q.speed * Math.cos(q.pitch) * Math.sin(q.yaw), 3)
    near(q.speed * Math.cos(q.pitch) * Math.cos(q.yaw), catalog.physics.shotSpeed + 8)
    a.vy = 0
    step(g, 12)
    near(q.y, tip.y + velocity * 0.2)
    g.combat.fire(a)
    const next = g.frame.shots.at(-1)!
    near(next.speed * Math.sin(next.pitch), a.vy)
  }
})
test('Dimension Door is independent of reloads, begins at the muzzle and works during flight', () => {
  const { a, b, g } = game()
  place(b, 45, 0)
  equip(g, a, 'dimension-door')
  const tip = shotOrigin(a, g).tip
  g.combat.fire(a)
  assert.equal(g.frame.shots.length, 1)
  assert.equal(g.frame.shots[0].kind, 'bolt')
  a.slots.fill(2)
  a.cooldown = 2
  g.combat.use(a)
  assert.ok(a.door)
  assert.deepEqual(a.door.from, tip)
  assert.equal(g.frame.shots.length, 1)
  const f = decode(encode(g.frame))
  assert.ok(f.op === 'frame')
  assert.deepEqual(f.frame.pilots[0].door, a.door)
  step(g, 19)
  const at = aperture(a.door, g.frame.tick)
  assert.ok(at.z < tip.z - 20 && at.z > a.door.to.z)
  const old = position(a),
    slots = [...a.slots]
  Object.assign(a, { vx: 5, vz: -20, vy: 9, yaw: 1.3, spin: 0.54, grounded: false })
  g.combat.use(a)
  assert.equal(a.door, undefined)
  assert.equal(a.grounded, false)
  assert.deepEqual([a.vx, a.vz, a.vy, a.yaw, a.spin], [5, -20, 9, 1.3, 0.54])
  near(dist(at, a), 0)
  assert.deepEqual(a.slots, slots)
  const flash = g.frame.events.at(-1)!
  assert.equal(flash.kind, 'warp')
  assert.deepEqual(flash.end, old)
  assert.equal(cueFor(flash, catalog), 'warp')
})
test('an input edge opens just one door, even if the server keeps using the last command', () => {
  const { a, g } = game()
  equip(g, a, 'dimension-door')
  step(g, 1, a, { use: true })
  step(g, 12)
  assert.ok(a.door)
  assert.equal(g.frame.events.filter((e) => e.kind === 'door').length, 1)
  step(g, 1, a, { drop: true, use: true })
  assert.equal(a.door, undefined)
  assert.equal(a.flag, '')
  assert.equal(
    g.frame.events.some((e) => e.kind === 'warp'),
    false,
  )
})
function expectPortalBlocked(g: ReturnType<typeof game>['g'], a: ReturnType<typeof game>['a']) {
  const { door, ...before } = structuredClone(a)
  assert.ok(door)
  g.combat.use(a)
  assert.deepEqual(a, before, 'a blocked attempt consumes only the portal')
  const blocked = g.frame.events.at(-1)!
  assert.equal(blocked.kind, 'door')
  assert.equal(blocked.who, a.id)
  assert.equal(blocked.info, 'blocked')
  assert.equal(cueFor(blocked, g.catalog), undefined)
  assert.ok(!g.frame.events.some((e) => e.kind === 'warp'))
}
test('a portal flies through buildings and the boundary until used, expired or cancelled on death', () => {
  for (const blocks of [[], [blockSchema.parse({ at: [0, 0], height: 9, size: [20, 1] })]]) {
    const { a, b, g } = game({}, { blocks, size: [100, 100] })
    place(a, 0, 35)
    place(b, 23, 15)
    equip(g, a, 'dimension-door')
    g.combat.use(a)
    assert.ok(a.door)
    const door = a.door
    near(door.to.z, door.from.z - 875)
    step(g, 180)
    assert.equal(a.door, door)
    near(aperture(door, g.frame.tick).z, door.from.z - 750)
    a.yaw = Math.PI * 0.21
    expectPortalBlocked(g, a)
    step(g, 1, a, { use: true })
    assert.ok(a.door)
    assert.equal(a.door.start, g.frame.tick)
    g.combat.eliminate(a)
    assert.equal(a.door, undefined)
  }
})
test('a portal crosses a wall at the barrel and can warp after leaving thick cover', () => {
  const blocks = [
    blockSchema.parse({ at: [0, 0], height: 9, size: [20, 1], reflect: true }),
    blockSchema.parse({ at: [0, -24], size: [20, 22], height: 12, kind: 'hangar' }),
    blockSchema.parse({ at: [0, -44], size: [20, 8], height: 7, kind: 'ramp' }),
  ]
  const { a, b, g } = game({}, { blocks })
  place(a, 0, 4)
  place(b, 25, 0)
  equip(g, a, 'dimension-door')
  g.combat.use(a)
  const portal = a.door!
  assert.ok(portal)
  assert.ok(portal.from.z < 0)
  assert.deepEqual(a.slots, [0, 0, 0])
  step(g, 5)
  near(aperture(portal, g.frame.tick).z, portal.from.z - (250 * 5) / HZ)
  expectPortalBlocked(g, a)
  g.combat.use(a)
  step(g, 13)
  const at = aperture(a.door!, g.frame.tick)
  place(b, 0, at.z)
  expectPortalBlocked(g, a)
  g.combat.use(a)
  step(g, 16)
  g.combat.use(a)
  near(a.z, portal.from.z - (250 * 16) / HZ)
  assert(!a.door)
  assert(hullClear(g.map, a, outline(a.yaw, extents())))
  assert.equal(b.hp, 1)
  assert.equal(g.frame.shots.length, 0)
  assert(g.frame.events.every((e) => e.kind !== 'bounce'))
})
test('Dimension Door follows shot updates, adds three-axis tank velocity once and expires on the firing clock', () => {
  for (const [shotSpeed, shotRange, vy] of [
    [100, 350, 16],
    [60, 219, -9],
    [150, 340, 0],
    [80, 351, 3],
  ]) {
    const { a, b, g } = game({}, { size: [2000, 2000] })
    Object.assign(g.catalog.physics, { shotSpeed, shotRange })
    place(a, 0, 0, 0.77, 60)
    place(b, 150, 0)
    Object.assign(a, { vx: -4, vy, vz: 7, grounded: false })
    equip(g, a, 'dimension-door')
    const ordinary = flight(g.catalog.physics, {}, true)
    g.combat.use(a)
    const d = a.door!
    assert(d)
    near(d.expires - d.start, HZ * ordinary.life)
    const origin = shotOrigin(a, g)
    assert.deepEqual(d.from, origin.tip)
    const time = 0.213,
      point = aperture(d, d.start + time * HZ)
    near((point.x - d.from.x) / time, 2.5 * ordinary.speed * Math.sin(origin.yaw) - 4)
    near((point.y - d.from.y) / time, vy)
    near((point.z - d.from.z) / time, -2.5 * ordinary.speed * Math.cos(origin.yaw) + 7)
    Object.assign(a, { vx: 1, vz: 3, vy: 0, yaw: -1 })
    step(g, Math.ceil(d.expires - d.start) - 1)
    assert.equal(a.door, d)
    step(g, 1)
    assert.equal(a.door, undefined)
    assert.equal(
      g.frame.events.some((e) => e.kind === 'warp'),
      false,
    )
    assert(!a.cooldown)
  }
})
test('a falling door stays on its launch vector when the tank will land on a low platform', () => {
  const platform = blockSchema.parse({ at: [0, 0], size: [18, 12], height: 1 })
  const { a, b, g } = game({}, { blocks: [platform] })
  place(b, 35, 0)
  place(a, 0, 4.42 + 250 / 3, 0, 2)
  Object.assign(a, { vy: -6, grounded: false })
  equip(g, a, 'dimension-door')
  g.combat.use(a)
  const d = a.door!
  const mid = aperture(d, d.start + HZ / 6)
  near(mid.y, d.from.y - 1)
  near(mid.z, d.from.z - 250 / 6)
  near(d.to.y, d.from.y - 6 * 3.5)
  g.frame.tick = d.start + HZ / 3
  g.combat.use(a)
  assert(!a.door)
  near(a.y, 1)
  near(a.vy, -6)
  assert(hullClear(g.map, a, outline(a.yaw, extents())))
})
test('a descending portal keeps flying underground and cannot warp back onto the surface', () => {
  const { a, g } = game({}, { size: [2000, 2000] })
  place(a, 0, 0, 0, 2)
  Object.assign(a, { vy: -10, grounded: false })
  equip(g, a, 'dimension-door')
  g.combat.use(a)
  const d = a.door!
  g.frame.tick = d.start + HZ
  const at = aperture(d, g.frame.tick)
  near(at.y, d.from.y - 10)
  near(at.z, d.from.z - 250)
  assert.ok(at.y < 0 && d.to.y < at.y)
  expectPortalBlocked(g, a)
})
test('an in-bounds portal cannot fit an overhanging hull by nudging the landing inwards', () => {
  const { a, b, g } = game({}, { size: [100, 100] })
  place(b, 0, 0)
  const size = extents()
  place(a, 50 - (size.r + size.length) / 2, 35)
  equip(g, a, 'dimension-door')
  g.combat.use(a)
  const d = a.door!
  g.frame.tick = d.start + 5
  const at = aperture(d, g.frame.tick)
  assert.ok(hullClear(g.map, at, outline(0, size)))
  // Keep the player clear of the edge, then turn so the destination no longer fits.
  a.x = 0
  a.yaw = Math.PI / 2
  assert.ok(!hullClear(g.map, at, outline(a.yaw, size)))
  expectPortalBlocked(g, a)
})
test('a door still moves on its final tick and the next press launches another', () => {
  const { a, g } = game({}, { size: [100, 100] })
  equip(g, a, 'dimension-door')
  step(g, 1, a, { use: true })
  const d = a.door!
  assert.equal(d.expires - d.start, 210)
  step(g, 209)
  assert.equal(a.door, d)
  near(aperture(d, g.frame.tick).z, d.to.z + 250 / HZ)
  step(g, 1, a, { use: true })
  assert.equal(a.door?.start, g.frame.tick)
  assert.equal(g.frame.events.filter((e) => e.kind === 'door').length, 2)
  assert.equal(
    g.frame.events.some((e) => e.kind === 'warp'),
    false,
  )
})
test('a clear-path custom door flies through the wall but forbids warping through it', () => {
  const wall = blockSchema.parse({ at: [0, 0], height: 9, size: [20, 1] })
  for (const z of [4, 35]) {
    const { a, g } = game({}, { blocks: [wall] })
    place(a, 0, z)
    g.catalog.flags.custom = flagSchema.parse({
      ...g.catalog.flags['dimension-door'],
      id: 'custom',
      use: { kind: 'door', speed: 200, through: false },
    })
    equip(g, a, 'custom')
    g.combat.use(a)
    const d = a.door!
    g.frame.tick = d.start + HZ / 2
    near(aperture(d, g.frame.tick).z, d.from.z - 100)
    expectPortalBlocked(g, a)
  }
})
test('both held and active Phantom Zone opt out of ricochets, even on reflective walls', () => {
  const wall = blockSchema.parse({ at: [0, 0], height: 9, size: [16, 1], reflect: true })
  for (const zone of [true, false]) {
    const { a, b, g } = game({}, { blocks: [wall], size: [90, 90] })
    place(b, 25, 0)
    equip(g, a, 'phantom-zone')
    a.zoned = zone
    g.combat.fire(a)
    assert.equal(g.frame.shots[0]?.bounces, 0)
    step(g, 11)
    assert.equal(g.frame.shots.length, zone ? 1 : 0)
    step(g, 40)
    if (zone) assert.ok(g.frame.shots[0].z < -g.map.size[1] / 2)
    step(g, 180)
    assert.equal(g.frame.shots.length, 0)
    assert.equal(
      g.frame.events.some((e) => e.kind === 'bounce'),
      false,
    )
  }
})
function reaction(blocks: Block[] = []) {
  const { a, b, g } = game({ mode: 'skirmish' }, { blocks })
  const add = (x: number, z: number, friend = false) => {
    const id = 'p' + g.frame.pilots.length
    const p = g.add(id, id, friend ? a.team : b.team, a.model)
    p.team = friend ? a.team : b.team
    place(p, x, z)
    p.protected = 0
    return p
  }
  equip(g, a, 'gruesome-killer')
  return { a, b, g, add }
}
test('a chain travels across a formation with a delay, preserving attribution and at most one defeat per tank', () => {
  const { a, b, g, add } = reaction()
  const radius = g.catalog.flags[a.flag].shot.cascadeRadius!
  const gap = radius * 0.75
  const next = add(gap, b.z),
    last = add(2 * gap, b.z)
  const friend = add(9, -17, true),
    far = add(2 * gap + radius + 1, b.z),
    phase = add(12, -23)
  const invincible = add(13, -3)
  invincible.protected = 1.3
  equip(g, phase, 'phantom-zone')
  phase.zoned = true
  g.combat.fire(a)
  g.flags.clear(a)
  step(g, 14)
  assert.equal(b.hp, 0)
  assert.equal(next.hp, 1)
  step(g, 12)
  assert.equal(next.hp, 0)
  assert.equal(last.hp, 1)
  step(g, 30)
  assert.equal(last.hp, 0)
  assert.equal(a.kills, 3)
  assert.equal(g.frame.scores[a.team], 3)
  for (const p of [invincible, friend, phase, far, a]) assert.equal(p.hp, 1, p.name)
  const blasts = g.frame.events.filter((e) => e.kind === 'blast')
  assert.deepEqual(
    blasts.map((e) => e.who),
    [b.id, next.id, last.id],
  )
  assert.ok(blasts.every((e) => e.defeat === 'mushroom' && e.other === a.id && e.value === radius))
})
test('a reflected knockout starts the same chain at the shooter, including while waiting to respawn', () => {
  const wall = blockSchema.parse({ at: [0, 0], size: [16, 1], height: 9, reflect: true })
  const { g, a, b, add } = reaction([wall])
  const radius = g.catalog.flags[a.flag].shot.cascadeRadius!
  assert.equal(radius, 36)
  place(a, 0, 12)
  place(b, radius, a.z)
  const next = add(2 * radius, a.z),
    friend = add(-8, a.z, true),
    safe = add(-radius - 0.01, a.z)
  const before = position(a)
  g.combat.fire(a)
  for (let i = 0; i < 36 && a.hp; i++) step(g, 1)
  assert.equal(a.hp, 0)
  assert.ok(g.frame.events.some((e) => e.kind === 'bounce'))
  const initial = g.frame.events.find((e) => e.kind === 'blast')!
  assert.equal(initial.who, a.id)
  assert.equal(initial.other, a.id)
  assert.deepEqual(position(initial), before)
  assert.equal(a.flag, '')
  step(g, cascadeTicks - 1)
  assert.equal(b.hp, 1)
  step(g, 1)
  assert.equal(b.hp, 0)
  assert.equal(next.hp, 1)
  step(g, cascadeTicks * 2)
  assert.equal(next.hp, 0)
  assert.equal(friend.hp, 1)
  assert.equal(safe.hp, 1)
  assert.equal(a.kills, 2)
  assert.equal(a.losses, 1)
  assert.equal(a.teamKills, 0)
  assert.equal(g.frame.scores[a.team], 2)
  const blasts = g.frame.events.filter((e) => e.kind === 'blast')
  assert.deepEqual(
    blasts.map((e) => e.who),
    [a.id, b.id, next.id],
  )
  assert.ok(blasts.every((e) => e.defeat === 'mushroom' && e.other === a.id && e.value === radius))
})
test('a shield absorbs a single overlapping chain and a nonlethal hit cannot start one', () => {
  const { a, b, g, add } = reaction()
  const mirror = add(-9, -16),
    c = add(9, -16),
    shielded = add(0, -20)
  equip(g, shielded, 'shield')
  b.hp = 2
  g.combat.fire(a)
  step(g, 22)
  assert.ok(g.frame.pilots.every((p) => p.hp))
  assert.equal(g.frame.events.filter((e) => e.kind === 'blast').length, 0)
  g.combat.fire(a)
  step(g, 60)
  assert.equal(mirror.hp + c.hp, 0)
  assert.equal(shielded.shield, 2)
  assert.equal(shielded.hp, 1)
  assert.equal(g.frame.events.filter((e) => e.kind === 'block').length, 1)
})
test('new effects assemble by trait, including under unrelated flag and team names', () => {
  const f = defineFlag(
    { id: 'lark', name: 'Lark', code: 'Z7', color: '#feedce', family: 'drive', description: 'Test' },
    { sight: { radarDisguise: true } },
    { shot: { inheritVertical: true } },
    { use: { kind: 'door', speed: 55, range: 18 } },
  )
  const { a, b, g } = game()
  g.catalog.flags.lark = f
  equip(g, a, 'lark')
  assert.equal(radarTeam(b, a, g.catalog), b.team)
  g.combat.use(a)
  assert.ok(a.door)
  near(dist(a.door.to, a.door.from), 18)
  near(a.door.expires - a.door.start, (18 / 55) * HZ)
  step(g, 19)
  near(dist(aperture(a.door, g.frame.tick), a.door.from), (55 * 19) / HZ)
  step(g, 1)
  assert.equal(a.door, undefined)
  for (const bad of [
    { ...f, use: { kind: 'door', speed: 0, range: 30 } },
    { ...f, use: { kind: 'lock' } },
    { ...f, shot: { kind: 'beam', inheritVertical: true } },
    { ...f, shot: { cascadeRadius: 5, teamCascade: true } },
  ])
    assert.ok(!flagSchema.safeParse(bad).success)
})

test('team cues distinguish winning, losing and unrelated objectives even at zero distance', () => {
  const { a, b, g } = game()
  const mate = { ...a, id: 'p3' },
    other = { ...b, id: 'p4', team: 'finches' }
  const listen = (
    pilot: typeof a,
    kind: 'take' | 'score' | 'return' | 'charge',
    team: string,
    info?: string,
  ) => {
    const event = { ...position(a), who: pilot.id, team, kind, info }
    return worldCue(event, a, pilot, g)?.cue
  }
  assert.equal(listen(b, 'take', other.team), undefined)
  assert.equal(listen(other, 'score', other.team, b.team), undefined)
  assert.equal(listen(b, 'charge', b.team), undefined)
  assert.equal(listen(b, 'return', b.team), undefined)
  assert.equal(listen(b, 'take', a.team), 'alert')
  assert.equal(listen(b, 'score', b.team, a.team), 'lost')
  assert.equal(listen(a, 'take', b.team), 'pickup')
  assert.equal(listen(a, 'take', a.team), 'pickup')
  assert.equal(listen(mate, 'take', a.team), undefined)
  assert.equal(listen(b, 'take', b.team), undefined)
  assert.equal(listen(mate, 'take', other.team), 'take')
  assert.equal(listen(mate, 'score', a.team, b.team), 'score')
  assert.equal(listen(mate, 'score', a.team, '*'), 'score')
  assert.equal(listen(other, 'take', '*'), undefined)
  assert.equal(listen(a, 'take', '*'), 'pickup')
  assert.equal(listen(mate, 'take', '*'), undefined)
})
test('proximity damage reaches the indicated edge once on the shared cascade tick', () => {
  const { g, a, b, add } = reaction()
  const radius = g.catalog.flags[a.flag].shot.cascadeRadius!
  const onEdge = add(radius, b.z)
  const beyond = add(-radius - 0.01, b.z)
  g.combat.fire(a)
  for (let i = 0; i < 30 && b.hp; i++) step(g, 1)
  assert.equal(b.hp, 0)
  const event = g.frame.events.find((e) => e.kind === 'blast')
  assert.equal(event?.value, radius)
  assert.equal(event?.x, b.x)
  assert.equal(event?.z, b.z)
  step(g, cascadeTicks - 1)
  assert.equal(onEdge.hp, 1)
  step(g, 1)
  assert.equal(onEdge.hp, 0)
  assert.equal(beyond.hp, 1)
  step(g, cascadeTicks * 2)
  assert.equal(beyond.hp, 1)
  assert.equal(a.kills, 2)
})

test('the visible portal, radar clock and point lamp track the same small aperture and fade on time', async () => {
  const { Doors } = await import('../src/client/render/gpu/doors.js')
  const { Lamps } = await import('../src/client/render/gpu/lamps.js')
  const { apertureTick } = await import('../src/client/presentation.js')
  const T = await import('three')
  const { g, a } = game()
  equip(g, a, 'dimension-door')
  g.combat.use(a)
  const marker = a.door!
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera()
  camera.position.set(a.x, a.y + marker.eyeHeight, a.z)
  camera.updateMatrixWorld()
  const lamps = new Lamps(scene, g),
    visual = new Doors(g.catalog)
  const f = { ...g.frame, tick: 12, presentationTick: 9.2 }
  visual.update(f, camera.position, a, false, 0)
  lamps.update(f, camera, 0.01, true, false, 1)
  const pos = aperture(marker, apertureTick(f))
  assert.equal(visual.mesh.count, 2, 'a separate launch ripple stays near the muzzle')
  const mat = visual.mesh.instanceMatrix.array
  assert.equal(mat[16 + 10], 2)
  assert.ok(Math.abs(mat[16 + 2] - marker.from.z) < Math.abs(pos.z - marker.from.z))
  visual.update(f, camera.position, a, true, 0)
  assert.equal(visual.mesh.count, 1, 'reduced motion keeps only the moving portal')
  visual.update({ ...f, presentationTick: 26 }, camera.position, a, false, 0)
  assert.equal(visual.mesh.count, 1, 'the launch pulse fades before the aperture expires')
  visual.update(f, camera.position, a, false, 0)
  near(mat[2], pos.z, 1e-4)
  assert(mat[3] > 0.82 && mat[3] <= 0.91)
  assert.equal(mat[11], 1)
  const lamp = scene.children[0] as import('three').PointLight
  near(lamp.position.z, pos.z)
  assert(lamp.intensity > 0)
  f.presentationTick = HZ
  visual.update(f, camera.position, a, false, 0)
  assert.ok(mat[2] < -g.map.size[1] / 2)
  const beyond = mat[2]
  f.presentationTick += 0.5
  visual.update(f, camera.position, a, false, 0)
  near(beyond - mat[2], 250 / HZ / 2, 1e-4)
  near(mat[3], 0.9)
  f.presentationTick = marker.expires
  visual.update(f, camera.position, a, false, 0)
  lamps.update(f, camera, 0.01, true, false, 1)
  assert.equal(visual.mesh.count, 0)
  assert.equal(lamp.intensity, 0)
  visual.mesh.geometry.dispose()
  for (const material of [visual.mesh.material].flat()) material.dispose()
  visual.mesh.dispose()
})

test('a travelling Dimension Door portal crosses cover, hits only active phantoms and remains usable', () => {
  const wall = blockSchema.parse({ at: [0, 0], size: [25, 1], height: 7 })
  const { g, a, b } = game({}, { blocks: [wall] })
  equip(g, a, 'dimension-door')
  equip(g, b, 'phantom-zone')
  b.zoned = true
  const outside = g.add('outside', 'Solid', b.team, b.model)
  place(outside, 0, 5)
  outside.protected = 0
  equip(g, outside, 'phantom-zone')
  g.combat.use(a)
  const door = a.door!
  step(g, 7)
  assert.equal(outside.hp, 1)
  assert.equal(b.hp, 0)
  assert.equal(a.kills, 1)
  assert.equal(a.door, door)
  assert.equal(g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)?.other, a.id)
  step(g, 2)
  const destination = aperture(door, g.frame.tick)
  g.combat.use(a)
  assert.equal(a.door, undefined)
  assert.ok(dist(a, destination) < 0.01)
})
test('a portal sweeps between frames but respects friendly fire, elevation, protection and each tank once', () => {
  for (const scenario of [
    'team',
    'team damage',
    'high',
    'protected',
    'side',
    'normal',
    'zoned',
    'disabled',
    'two hp',
  ] as const) {
    const { g, a, b } = game({ friendlyFire: scenario === 'team damage' })
    const custom = flagSchema.parse({
      ...g.catalog.flags['dimension-door'],
      id: 'ring',
      use: { kind: 'door', through: true, speed: 750, hitZoned: scenario !== 'disabled' },
    })
    g.catalog.flags.ring = custom
    equip(g, a, 'ring')
    equip(g, b, 'phantom-zone')
    place(b, scenario === 'side' ? 4 : 0, 1.33, 0, scenario === 'high' ? 3 : 0)
    b.zoned = scenario !== 'normal'
    if (scenario.startsWith('team')) b.team = a.team
    if (scenario === 'protected') b.protected = 1
    if (scenario === 'two hp') b.hp = 2
    g.combat.use(a)
    step(g, 4)
    assert.equal(b.hp, scenario === 'team damage' || scenario === 'zoned' ? 0 : 1, scenario)
  }
  const { g, a, b } = game()
  equip(g, a, 'dimension-door')
  equip(g, b, 'phantom-zone')
  b.zoned = true
  b.hp = 3
  g.combat.use(a)
  step(g, 10)
  assert.equal(b.hp, 2)
})
test('an ordinary round cannot hit a zoned tank, including while carrying Dimension Door', () => {
  for (const weapon of ['', 'dimension-door', 'super-bullet', 'shock-wave']) {
    const { g, a, b } = game()
    if (weapon) equip(g, a, weapon)
    equip(g, b, 'phantom-zone')
    place(b, 0, 2)
    b.zoned = true
    g.combat.fire(a)
    step(g, 60)
    assert.equal(b.hp, weapon === 'super-bullet' || weapon === 'shock-wave' ? 0 : 1, weapon)
  }
})
