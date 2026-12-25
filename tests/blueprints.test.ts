import * as THREE from 'three'
import { Waves, WaveOptics } from '../src/client/render/gpu/waves.js'
import { Lamps } from '../src/client/render/gpu/lamps.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog, game, equip, place, step } from './fixture.js'
import { defineFlag, defineTeam, type Traits } from '../src/shared/blueprints.js'
import { shotTint, onRadar } from '../src/shared/shots.js'
import { blockSchema, flagSchema } from '../src/shared/content.js'
import { cueFor } from '../src/client/cues.js'
import { Beams } from '../src/client/render/gpu/beams.js'
import { Match } from '../src/server/match.js'
import { teamFlagCode, paletteFor } from '../src/shared/types.js'
import { encode, decode } from '../src/shared/wire.js'
import { activeGroups, flagGroup, flagLimits, flagUse } from '../src/shared/flag-guide.js'

test('flags own their Use prompts including the second press and older pack defaults', () => {
  for (const f of Object.values(catalog.flags)) {
    if (f.use) assert.ok(f.use.description, f.id)
    else assert.equal(flagUse(f), undefined, f.id)
  }
  assert.equal(flagUse(undefined), undefined)
  const original = catalog.flags['dimension-door']
  const custom = flagSchema.parse({
    ...original,
    use: { kind: 'door', description: 'Send beacon', activeDescription: 'Recall beacon' },
  })
  assert.equal(flagUse(custom), 'Send beacon')
  assert.equal(flagUse(custom, true), 'Recall beacon')
  assert.equal(flagUse({ ...original, use: { kind: 'door' } }, true), 'Warp to portal')
  assert.equal(flagUse({ ...catalog.flags['guided-missile'], use: undefined }), 'Lock target')
  assert.ok(!flagSchema.safeParse({ ...custom, use: { kind: 'door', description: '  ' } }).success)
})

test('the guide uses actual hit, duration and use limits and only lists populated groups', () => {
  const stacked = defineFlag(
    {
      id: 'watch',
      code: 'W9',
      name: 'Watch',
      description: 'test',
      family: 'signal',
      color: '#fad955',
      charges: 1,
      duration: 6.25,
    },
    { chassis: { shield: 3 }, shot: { kind: 'beam' } },
  )
  const locked = { ...stacked, duration: 0, charges: undefined, sticky: true, chassis: {} }
  const removable = {
    ...stacked,
    family: 'squall' as const,
    duration: 0,
    charges: undefined,
    chassis: { shield: 1 },
  }
  assert.deepEqual(flagLimits(stacked), ['6.25s', '3 hits', '1 use'])
  assert.deepEqual(flagLimits(locked), ['Held'])
  assert.equal(flagGroup(locked), 'sticky')
  assert.equal(flagGroup(removable), 'squall')
  assert.deepEqual(flagLimits(removable), ['1 hit'])
  assert.deepEqual(activeGroups([locked, stacked, stacked]), ['signal', 'sticky'])
})

test('both rays resolve on the host immediately with independent colors, cores, sounds and durations', () => {
  for (const key of ['laser', 'thief']) {
    const { a, b, g } = game({ ricochet: false })
    equip(g, a, key)
    equip(g, b, 'shield')
    g.drainEvents()
    g.combat.fire(a)
    const packet = decode(encode(g.frame))
    assert(packet.op === 'frame')
    assert.equal(packet.frame.shots.length, 0)
    const rays = packet.frame.events.filter((e) => e.kind === 'beam')
    assert(rays.length >= 1)
    const [first] = rays
    const fired = packet.frame.events.find((e) => e.kind === 'fire')!
    assert.equal(first.shot, fired.shot)
    assert.equal(first.info, key)
    assert.equal(cueFor(fired, catalog), key)
    assert.equal(cueFor(first, catalog), undefined)
    assert.equal(b.hp, 1)
    const steal = key === 'thief'
    assert.equal(b.flag, steal ? '' : 'shield')
    assert.equal(b.shield, steal ? 0 : 2)
    assert.equal(a.shield, steal ? 3 : 0)
    assert.equal(a.flag, steal ? 'shield' : key)
    const beams = new Beams()
    try {
      for (const e of rays) beams.add(e, catalog)
      beams.update(0.016, false)
      assert.equal(beams.mesh.count, rays.length)
      const seg = beams.segments[0]
      assert.equal(seg.core, steal ? 'soft' : 'hot')
      assert.equal(seg.refraction, steal ? 0.62 : 0)
      assert.equal(seg.life, steal ? 0.175 : 0.35)
      assert.equal(seg.color, steal ? '#22faff' : paletteFor(catalog, a.team).hud)
      if (steal) {
        assert.equal(a.cooldown, 0.87)
        g.combat.fire(a)
        assert.equal(g.frame.shots.length, 0)
        step(g, 2)
        assert(a.cooldown > 0.8)
      }
      beams.update(0.42, false)
      beams.update(0.01, false)
      assert.equal(beams.mesh.count, 0)
    } finally {
      beams.mesh.geometry.dispose()
      beams.mesh.material.dispose()
      beams.mesh.dispose()
    }
  }
})
test('a cyan transfer ray can take a cloaking power and can retrieve a teammate’s flag', () => {
  for (const friendly of [false, true]) {
    const { g, a, b } = game()
    if (friendly) b.team = a.team
    equip(g, b, 'cloaking')
    equip(g, a, 'thief')
    g.combat.fire(a)
    assert.equal(b.flag, '')
    assert.equal(a.flag, 'cloaking')
    assert.equal(b.hp, 1)
  }
  const { g, a, b } = game()
  equip(g, b, 'cloaking')
  equip(g, a, 'laser')
  g.combat.fire(a)
  assert.equal(b.hp, 1)
  const match = game()
  place(match.b, ...match.g.base(match.a))
  step(match.g, 1)
  assert.equal(match.b.teamFlag, match.a.team)
  place(match.b, 0, -20)
  equip(match.g, match.a, 'thief')
  match.g.combat.fire(match.a)
  assert.equal(match.b.teamFlag, '')
  assert.equal(match.a.flag, '')
  assert.equal(match.a.teamFlag, match.a.team)
  assert.equal(match.g.frame.teamFlags[0].reset, 0)
  assert.equal(match.a.assists, 1)
})
test('reflection segments stop at each wall, map gates leave no ray across the gap and a volley sounds once', () => {
  const wall = blockSchema.parse({ at: [0, 4], size: [14, 2], height: 6 })
  const { g, a } = game({}, { blocks: [wall] })
  equip(g, a, 'laser')
  g.drainEvents()
  g.combat.fire(a)
  const rays = g.frame.events.filter((e) => e.kind === 'beam')
  assert(rays.length >= 2)
  assert.ok(rays[0].end!.z > 5 && rays[0].end!.z < 5.2)
  assert.ok(Math.abs(rays[0].end!.z - rays[1].z) < 0.05)
  assert.equal(g.frame.events.filter((e) => cueFor(e, catalog) === 'laser').length, 1)
  const gates = game(
    { ricochet: false },
    {
      gates: [
        [
          { at: [0, 4], yaw: 0 },
          { at: [44, 0], yaw: -90 },
        ],
      ],
    },
  )
  equip(gates.g, gates.a, 'thief')
  gates.g.combat.fire(gates.a)
  const [first, second] = gates.g.frame.events.filter((e) => e.kind === 'beam')
  assert(first?.end && second?.end)
  assert(Math.abs(first.end.z - 4) < 0.001)
  assert(second.x > 44)
  assert.equal(first.shot, second.shot)
})
test('a pack can replace every flag, team and palette with composed data and retain all behavior', () => {
  const ray: Traits = {
    shot: { kind: 'beam', range: 0.6, damage: 0, effect: 'mark', visual: { tint: 'flag', width: 1.6 } },
    audio: { jump: 'flap', fire: 'hunt' },
  }
  const shade: Traits = {
    shot: { silent: true, visual: { core: 'hollow', seconds: 0.19 } },
    motion: { turn: 1.36 },
  }
  const f = defineFlag(
    {
      id: 'test-amber',
      name: 'Test only',
      description: 'Ephemeral test',
      code: 'X',
      color: '#dd7700',
      family: 'signal',
    },
    ray,
    shade,
  )
  assert.equal(f.shot.visual?.width, 1.6)
  assert.equal(f.shot.visual?.core, 'hollow')
  assert(!ray.shot?.visual?.core)
  const teams = {},
    palettes = {}
  for (const id of ['dawn', 'dusk']) {
    const { team, palette } = defineTeam(
      { id, name: id, order: 1, symbol: 'leaf', code: id.slice(-1).toUpperCase() },
      {
        id: 'color-' + id,
        name: 'Sample',
        body: '#337799',
        deep: '#002244',
        hud: '#bbffcc',
        light: '#aaddff',
      },
    )
    Object.assign(teams, { [id]: team })
    Object.assign(palettes, { [palette.id]: palette })
  }
  const { g: template } = game()
  const map = { ...template.map, pickups: [{ at: [0, 12] as [number, number], pool: [f.id], cooldown: 2 }] }
  const defaults = { ...template.rules, teams: ['dawn', 'dusk'], ricochet: false }
  const pack = { ...catalog, defaults, flags: { [f.id]: f }, maps: { [map.id]: map }, teams, palettes }
  const g = new Match(pack, defaults)
  const a = g.add('a', 'One', 'dawn', 'comet'),
    b = g.add('b', 'Two', 'dusk', 'bubble')
  place(a, 0, 12)
  place(b, 0, -12)
  a.protected = b.protected = 0
  g.frame.stage = 'play'
  g.frame.remaining = 80
  step(g, 1)
  assert.equal(a.flag, f.id)
  g.combat.fire(a)
  assert(b.marked > 0 && b.hp === 1)
  assert.equal(teamFlagCode(pack, b.team), 'K*')
  assert.equal(shotTint(pack, a.team, f.id), '#dd7700')
  assert.equal(shotTint(pack, a.team, ''), '#bbffcc')
  assert.equal(onRadar(pack, f.id, a.id, b.id), false)
  assert.equal(onRadar(pack, f.id, a.id, b.id, true), true)
  assert.equal(onRadar(pack, f.id, a.id, a.id), true)
  assert.equal(
    cueFor(
      g.frame.events.find((e) => e.kind === 'fire')!,
      pack,
    ),
    'hunt',
  )
  assert.equal(cueFor({ ...a, kind: 'launch', info: f.id, who: a.id }, pack), 'flap')
})
test('unsafe team damage overrides, arbitrary assets and invalid combinations fail validation', () => {
  for (const layer of [
    { shot: { visual: { body: 'custom-script' } } },
    { shot: { allowFriendlyTransfer: true, damage: 1, effect: 'steal' } },
    { shot: { kind: 'beam', seek: 1 } },
    { shot: { visual: { seconds: 200 } } },
    { audio: { fire: 'https://example.test/clip.wav' } },
  ])
    assert.equal(flagSchema.safeParse({ ...catalog.flags.thief, ...layer }).success, false)
})
test('swapping compact powers in a low tunnel never expands the hull between transfers', () => {
  const passage = blockSchema.parse({ kind: 'bridge', at: [0, 12], size: [8, 8], floor: 1.57, height: 1 })
  const { g, a, b } = game({ ricochet: false }, { blocks: [passage] })
  // This custom tunnel only admits blueprints which opt into a
  // height reduction. The standard Tiny and Thief keep full eye height.
  g.catalog.flags.thief = { ...g.catalog.flags.thief, motion: { size: 0.5, height: 0.5 } }
  g.catalog.flags.tiny = { ...g.catalog.flags.tiny, motion: { size: 0.4, height: 0.4 } }
  equip(g, a, 'thief')
  equip(g, b, 'tiny')
  g.drainEvents()
  g.combat.fire(a)
  assert.equal(a.flag, 'tiny')
  assert.equal(b.flag, '')
  assert.deepEqual([a.x, a.y, a.z, a.vy], [0, 0, 12, 0])
  assert.deepEqual(
    g.frame.events.filter((e) => e.who === a.id && ['grab', 'clean'].includes(e.kind)).map((e) => e.kind),
    ['grab'],
  )
})
test('composed radial paths honor the same transfer and visibility filters as rays', () => {
  for (const kind of ['wave', 'pod'] as const) {
    for (const pass of [true, false]) {
      const { g, a, b } = game()
      b.team = a.team
      place(b, 0, 10)
      equip(g, b, 'cloaking')
      const f = defineFlag(
        { id: 'custom', name: 'Test', code: 'XX', description: 'Test', family: 'shot', color: '#ff0044' },
        { shot: { kind, radius: 8, areaLife: 0.6, ...(kind === 'pod' ? { armingDelay: 0.12 } : {}) } },
        {
          shot: {
            effect: 'steal',
            allowFriendlyTransfer: true,
            passCloaked: pass,
            damage: 0,
            visual: { width: 1.25, brightness: 1.4 },
          },
        },
      )
      g.catalog.flags[f.id] = f
      g.flags.equip(a, f)
      g.combat.fire(a)
      const shot = g.frame.shots[0]
      assert.equal(shot.speed, 0)
      assert.equal(shot.maxLife, 0.6)
      assert.equal(shot.bounces, 0)
      step(g, 6)
      assert.equal(a.flag, 'custom')
      step(g, 16)
      assert.equal(a.flag, pass ? 'custom' : 'cloaking', kind)
      assert.equal(b.flag, pass ? 'cloaking' : '')
      assert.equal(a.hp, 1)
      assert.equal(b.hp, 1)
    }
  }
})
test('construction rejects unused layers, duplicate formats and impossible timers', () => {
  const info = {
    id: 'sample',
    name: 'Sample',
    description: 'Test',
    family: 'shot' as const,
    color: '#000000',
    code: 'EX',
  }
  assert.throws(() => defineFlag(info), /Add an effect/)
  assert.throws(() => defineFlag(info, { shot: { kind: 'bolt', visual: { seconds: 0.3 } } }), /beam/i)
  assert.throws(() => defineFlag(info, { shot: { kind: 'beam', visual: { smoke: true } } }), /travelling/)
  assert.throws(() => defineFlag(info, { shot: { kind: 'pod', areaLife: 0.35 } }), /shorter/)
  assert.doesNotThrow(() => defineFlag(info, { shot: { kind: 'pod', areaLife: 0.35, armingDelay: 0 } }))
  assert.throws(() => defineFlag(info, { shot: { kind: 'pod', armingDelay: 1, areaLife: 0.5 } }), /shorter/)
})

test('driving past the near end of a beam keeps its cockpit profile and leaves the radar and bounces in place', () => {
  for (const key of ['laser', 'thief']) {
    const { a, g } = game()
    equip(g, a, key)
    g.combat.fire(a)
    const beams = new Beams()
    try {
      const y = 1.57
      const reach = key === 'thief' ? 2.26 : 4.42
      const origin = { x: 0, y, z: 12 - reach }
      const path = { kind: 'beam' as const, who: a.id, team: a.team, shot: 14, info: key }
      const wall = { x: 0, y, z: -66 }
      beams.add({ ...path, ...origin, end: wall }, catalog)
      beams.add({ ...path, ...wall, end: origin }, catalog)
      const data = beams.mesh.instanceMatrix.array
      for (const z of [12, 10, 6, 4, -2]) {
        beams.update(0.015, false, a.id, { x: 0, y, z })
        assert.ok(Math.abs(data[2] - (z - reach)) < 0.0001)
        assert.ok(Math.abs(data[2] + data[6] - wall.z) < 0.0001)
        assert.equal(data[18], wall.z)
        assert.equal(beams.segments[0].from.z, origin.z)
      }
      beams.update(0.015, false, 'other', { x: 0, y, z: 3 })
      assert.ok(Math.abs(data[2] - origin.z) < 0.0001)
    } finally {
      beams.mesh.geometry.dispose()
      beams.mesh.material.dispose()
      beams.mesh.dispose()
    }
  }
})

test('an authored tint reaches the wave, its afterglow, and all associated scene lights', () => {
  const { g, a } = game()
  const f = defineFlag(
    { id: 'rose', code: 'RS', color: '#f52670', name: 'Rose', description: 'Test only', family: 'shot' },
    { shot: { kind: 'wave', visual: { tint: 'flag', width: 1.25, brightness: 1.5 } } },
  )
  g.catalog.flags[f.id] = f
  g.flags.equip(a, f)
  g.combat.fire(a)
  const pulse = g.frame.events.find((e) => e.kind === 'wave')!
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(a.x, 1.57, a.z + 4)
  const scene = new THREE.Scene(),
    lamps = new Lamps(scene, g)
  for (const kind of ['fire', 'wave', 'spark', 'bounce'] as const) lamps.event({ ...pulse, kind })
  lamps.update(g.frame, camera, 0.02, true, false)
  assert.equal(scene.children.length, 4)
  for (const light of scene.children as THREE.PointLight[]) {
    assert(light.intensity > 0)
    assert.equal('#' + light.color.getHexString(), f.color)
  }
  const waves = new Waves(g),
    late = new Waves(g)
  waves.event(pulse)
  step(g, 2)
  for (const w of [waves, late]) {
    w.update(g.frame, 1 / 30)
    const optics = new WaveOptics()
    assert.ok(optics.bind(w, camera, false))
    const { tints, widths } = optics.uniforms
    const v = tints.value[0]
    assert.equal('#' + new THREE.Color(v.x, v.y, v.z).getHexString(), f.color)
    assert.equal(widths.value[0], 1.25)
    assert.equal(v.w, 1.5)
    w.update({ ...g.frame, shots: [] }, 0.4)
    assert.ok(optics.bind(w, camera, false))
    assert(v.w > 0 && v.w < 1.5)
  }
})
test('beam refraction follows the visible path, obeys reduced motion and clears on expiry', () => {
  const { g, a } = game()
  const beams = new Beams(),
    waves = new Waves(g),
    optics = new WaveOptics(),
    camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 1.57, 12)
  camera.updateMatrixWorld()
  const shot = {
    kind: 'beam' as const,
    info: 'thief',
    x: 0,
    y: 1.57,
    z: 10,
    end: { x: 0, y: 1.57, z: -20 },
    team: a.team,
    who: a.id,
  }
  try {
    beams.add(shot, catalog)
    beams.update(0.08, false, a.id, camera.position)
    assert(optics.bind(waves, camera, false, beams))
    const u = optics.uniforms
    assert.equal(u.frontCount.value, 0)
    assert.equal(u.tubeCount.value, 1)
    const start = u.tubeStart.value[0],
      delta = u.tubeAxis.value[0]
    assert.ok(Math.abs(start.x) + Math.abs(start.y) < 0.00001)
    assert.ok(Math.abs(start.z + delta.z + 32) < 0.00001)
    assert.ok(Math.abs(delta.w - 0.62) < 1e-4)
    assert.ok(Math.abs(start.w - beams.segments[0].width) < 1e-5)
    assert(!optics.bind(waves, camera, true, beams))
    assert.equal(u.tubeCount.value, 0)
    beams.update(0.11, false)
    beams.update(0, false)
    assert(!optics.bind(waves, camera, false, beams))
    beams.add({ ...shot, info: 'laser' }, catalog)
    beams.update(0, false)
    assert(!optics.bind(waves, camera, false, beams))
    const base = catalog.flags.thief
    assert(flagSchema.safeParse({ ...base, shot: { visual: { refraction: 0.55 } } }).success)
    assert(!flagSchema.safeParse({ ...base, shot: { kind: 'wave', visual: { refraction: 0.55 } } }).success)
    assert(!flagSchema.safeParse({ ...base, shot: { kind: 'beam', visual: { refraction: 2 } } }).success)
    const alternate = defineFlag(
      { name: 'Wisp', description: 'Test', id: 'wisp', code: 'QX', color: '#123456', family: 'shot' },
      { shot: { kind: 'beam', visual: { core: 'soft', refraction: 0.35 } } },
    )
    const pack = { ...catalog, flags: { ...catalog.flags, [alternate.id]: alternate } }
    beams.add({ ...shot, info: alternate.id }, pack)
    beams.update(0, false)
    assert(optics.bind(waves, camera, false, beams))
    assert.equal(u.tubeCount.value, 1)
    assert.equal(delta.w, 0.35)
  } finally {
    beams.mesh.geometry.dispose()
    beams.mesh.material.dispose()
    beams.mesh.dispose()
  }
})
