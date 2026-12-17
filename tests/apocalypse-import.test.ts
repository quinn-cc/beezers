import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { compileApocalypse, encodeApocalypse } from '../scripts/import-apocalypse.js'
import { apocalypse, type ApocalypsePoint, type PackedApocalypse } from '../src/shared/apocalypse.js'
import { mapSchema } from '../src/shared/content.js'
import { travelGate } from '../src/shared/geometry.js'
import stock from '../src/shared/maps/apocalypse.json' with { type: 'json' }

const raw = inflateRawSync(Buffer.from(stock.packed, 'base64')).toString('utf8')
const source = JSON.parse(raw) as PackedApocalypse
const world = apocalypse()
const original = source.templates.filter((t) => t.kind === 'mesh' || t.kind === 'draw')
const bounds = (points: ApocalypsePoint[]) =>
  [0, 1, 2].map((i) => [Math.min(...points.map((v) => v[i])), Math.max(...points.map((v) => v[i]))])
const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' differs from ' + expected)

test('Apocalypse stores every indexed blueprint once and instantiates only the authored groups', () => {
  assert.equal(stock.sha256, '2046f346adb1663d3bb244972d654d21facf0591e982add3e38e1d011c22b76a')
  assert.equal(
    createHash('sha256').update(JSON.stringify(source.templates)).digest('hex'),
    'a44cf1efade594be45ef9149e66f0a394f25363e191972edb0acd075307d3a64',
  )
  assert.ok(stock.packed.length < 120 * 1024)
  assert.doesNotMatch(raw, /https?:\/\//)
  assert.equal(original.length, 130)
  for (const [field, total] of [
    ['vertices', 2461],
    ['uv', 5222],
    ['normals', 460],
    ['inside', 28],
  ] as const)
    assert.equal(
      original.reduce((sum, t) => sum + t[field].length, 0),
      total,
    )
  assert.equal(original.filter((t) => t.kind === 'mesh').flatMap((t) => t.faces).length, 3408)
  const used = new Set(source.instances.map((i) => i.template))
  const unused = source.templates.filter((_, i) => !used.has(i))
  assert.deepEqual([...new Set(unused.map((t) => t.definition))], ['pyramids', 'village'])
  assert.equal(unused.flatMap((t) => t.faces).length, 706)
  assert.equal(world.size, 800)
  assert.equal(world.meshes.length, 345)
  assert.equal(world.faces.length, 8116)
  assert.equal(world.meshes.flatMap((m) => m.vertices).length, 5937)
  assert.deepEqual(bounds(world.meshes.flatMap((m) => m.vertices)), [
    [-447, 447],
    [0, 226],
    [-447, 447],
  ])
  assert.equal(apocalypse(), world)
})

test('all active polygons preserve valid indices, winding, UVs and planar collision surfaces', () => {
  let triangles = 0
  for (const face of world.faces) {
    const {
      vertices,
      normal: [nx, ny, nz],
    } = face
    const mesh = world.meshes[face.mesh]
    assert.ok(mesh.faces.includes(face))
    assert.ok(world.materials[face.material])
    assert.ok(vertices.length >= 3)
    assert.ok(!face.normals.length || face.normals.length === vertices.length)
    assert.ok(!face.uv.length || face.uv.length === vertices.length)
    near(Math.hypot(nx, ny, nz), 1)
    const [x, y, z] = vertices[0]
    for (const p of vertices) {
      assert.ok(mesh.vertices.includes(p))
      near((p[0] - x) * nx + (p[1] - y) * ny + (p[2] - z) * nz, 0, 1e-5)
    }
    for (let i = 2; i < vertices.length; i++) {
      const [vx, vy, vz] = vertices[i - 1],
        [wx, wy, wz] = vertices[i]
      const a = vx - x,
        b = vy - y,
        c = vz - z,
        d = wx - x,
        e = wy - y,
        f = wz - z
      assert.ok(
        (b * f - c * e) * nx + (c * d - a * f) * ny + (a * e - b * d) * nz > 0,
        'winding at BZW line ' + mesh.line,
      )
      triangles++
    }
  }
  assert.equal(triangles, 9954)
})

test('nested placement preserves rotations, vertical scale, team swaps and local driver overrides', () => {
  const group = (name: string) => world.meshes.filter((m) => m.group === name)
  const ovals = group('all/base_pillars/base_pillar/base_oval')
  assert.equal(ovals.length, 16)
  const [x, y, z] = ovals[0].vertices[0]
  near(x, 83 + 9.25 / Math.sqrt(2))
  near(z, 20 + 9.25 / Math.sqrt(2))
  assert.equal(y, 10)
  assert.deepEqual(ovals[8].vertices[0], [-x, y, -z])
  assert.equal(ovals[1].vertices[0][1], 20)
  assert.equal(world.faces.filter((f) => f.physics === 'down5').length, 112)
  assert.equal(world.faces.filter((f) => f.physics === 'down11').length, 112)
  for (const [i, m] of ovals.entries()) {
    const driven = m.faces.filter((f) => f.physics)
    assert.equal(driven.length, 14)
    for (const face of driven) {
      assert.equal(face.material, i < 8 ? 'Roof_Tile' : 'Roof_Tile_Red')
      assert.deepEqual(face.driver, [0, i % 2 ? -11 : -5, 0])
    }
  }
  for (const [a, b, n] of [
    ['zero_green', 'zero_red', 476],
    ['Green_for_Flag', 'Red_for_Flag', 149],
    ['Warning_Stripes', 'Warning_Stripes_Red', 815],
    ['Roof_Tile', 'Roof_Tile_Red', 526],
  ] as const) {
    assert.equal(world.faces.filter((f) => f.material === a).length, n)
    assert.equal(world.faces.filter((f) => f.material === b).length, n)
  }
  assert.deepEqual(group('all/HOJ_tele_poles/corner_tele_pole')[0].vertices[0], [124, 27, -172.5])
  assert.deepEqual(group('N_Zone_Indicators')[0].vertices[0], [86.19229889, 30, -35])
  assert.deepEqual(group('egg')[0].vertices[0], [9.25, 47, 0])
  assert.deepEqual(group('all/ricobox')[0].vertices[0], [358.06180028, 1.58000004, -46.99980028])
  assert.equal(group('billboard-image').length, 20)
  assert.deepEqual(world.materials.Green_for_Flag.diffuse, [0.0863, 0.6784, 0.0157, 1])
  assert.equal(world.materials.Concrete_Pillars.textureMatrix, 'pillartrix')
  assert.deepEqual(world.textureMatrices.pillartrix.fixedscale, [12, 12])
  assert.equal(world.materials.invisible_noradar.noRadar, true)
  assert.deepEqual(world.dynamicColors.billboard1, [15, 0, 2, 0, 0, 0, 0])
})

test('primitive dimensions, bases, zones and both directions of all teleporter links are retained', () => {
  const kind = (name: string) => world.meshes.filter((m) => m.kind === name)
  assert.equal(kind('box').length, 40)
  assert.equal(kind('pyramid').length, 24)
  assert.deepEqual(bounds(kind('box')[0].vertices), [
    [-310, -290],
    [225, 226],
    [190, 210],
  ])
  assert.deepEqual(bounds(kind('pyramid')[0].vertices), [
    [198, 222],
    [0, 12],
    [-342, -318],
  ])
  assert.deepEqual(kind('pyramid')[0].vertices[4], [210, 12, -330])
  assert.equal(world.bases.length, 2)
  for (const [i, { position, size, color }] of world.bases.entries()) {
    assert.equal(color, i ? 1 : 2)
    assert.deepEqual(position, [i ? -103.5 : 103.5, 28, 0])
    assert.deepEqual(size, [15, 2, 15])
    assert.deepEqual(bounds(kind('base')[i].vertices), [
      [position[0] - 15, position[0] + 15],
      [28, 30],
      [-15, 15],
    ])
  }
  assert.equal(world.zones.length, 45)
  assert.equal(world.zones.filter((z) => z.safety.length > 0).length, 28)
  assert.deepEqual(
    world.gates.map((g) => [g.name, g.position, g.size, g.rotation, g.border, g.front, g.back]),
    [
      ['t4', [-390.5, 29, 200], [0.5, 10, 5], 0, 1.12, 't1:f', 't1:f'],
      ['t5', [390.5, 29, -200], [0.5, 10, 5], 0, 1.12, 't0:f', 't0:f'],
      ['t0', [103.5, 0, -172.5], [0.25, 20, 20], 270, 0, 't0:f', 't0:f'],
      ['t1', [-103.5, 0, 172.5], [0.25, 20, 20], 90, 0, 't1:f', 't1:f'],
      ['t2', [-287.5, 0, -287.5], [0.56, 14, 8.5], -45, 0, 't3:f', 't3:b'],
      ['t3', [287.5, 0, 287.5], [0.56, 14, 8.5], 135, 0, 't2:f', 't2:b'],
    ],
  )
  assert.equal(kind('frame').length, 2)
  for (const [i, frame] of kind('frame').entries()) {
    const [x, , z] = world.gates[i].position
    assert.equal(frame.faces.length, 12)
    for (const [px, py, pz] of frame.vertices) {
      near(Math.abs(px - x), 0.56)
      assert.ok([29, 39, 40.12].some((v) => Math.abs(v - py) < 1e-8))
      assert.ok([6.12, 7.24].some((v) => Math.abs(v - Math.abs(pz - z)) < 1e-8))
    }
  }
})

test('separate fence draw triangles and collision planes honor mesh, group and per-face permissions', () => {
  const masks = new Map<number, number>()
  for (const face of world.faces) {
    const bits = +face.driveThrough + 2 * +face.shootThrough + 4 * +face.ricochet
    masks.set(bits, (masks.get(bits) ?? 0) + 1)
  }
  assert.deepEqual(Object.fromEntries(masks), { 0: 6468, 1: 1242, 2: 16, 3: 374, 5: 8, 7: 8 })
  const draw = world.faces.filter((f) => f.kind === 'draw')
  assert.equal(draw.length, 32)
  assert.ok(draw.every((f) => f.driveThrough && f.shootThrough && f.uv.length === 3 && !f.ricochet))
  const fence = world.faces.filter((f) => f.material === 'tranz')
  assert.equal(fence.length, 16)
  assert.equal(fence.filter((f) => f.ricochet && !f.shootThrough).length, 8)
  assert.ok(
    world.meshes.filter((m) => m.group === 'all/BaseRico').every((m) => m.faces.every((f) => f.driveThrough)),
  )
})

test('the playable gate apertures, facing, target sides and relative offsets match every BZW link', () => {
  const map = mapSchema.parse(JSON.parse(readFileSync('content/maps/apocalypse.json', 'utf8')))
  assert.deepEqual(map.size, [world.size, world.size])
  const portals = map.gates.flat()
  assert.equal(portals.length, world.gates.length)
  const radians = Math.PI / 180
  for (const gate of world.gates) {
    const {
      position: [x, y, z],
      size: [depth, height, width],
    } = gate
    const opening = width + gate.border
    const source = portals.find((g) => g.at[0] === x && g.at[1] === z)
    assert.ok(source)
    assert.equal(source.floor, y)
    assert.equal(source.halfDepth, depth)
    assert.equal(source.height, height)
    near(source.halfWidth!, opening)
    // BZW links use local +X as forward and +Y across the opening.
    const a = gate.rotation * radians
    near(-Math.sin(source.yaw * radians), Math.cos(a))
    near(Math.cos(source.yaw * radians), -Math.sin(a))
    for (const side of [1, -1]) {
      const [name, face] = (side === 1 ? gate.front : gate.back).split(':')
      const target = world.gates.find((g) => g.name === name)!
      const out = face === 'f' ? 1 : -1
      const pass = (lateral: number, level: number) => {
        const point = (d: number) => ({
          x: x + d * Math.cos(a) - lateral * Math.sin(a),
          y: y + level,
          z: z - d * Math.sin(a) - lateral * Math.cos(a),
        })
        return travelGate(map, point(side), point(-side), 0)
      }
      assert.equal(pass(opening + 0.001, 0), null)
      assert.equal(pass(-opening - 0.001, 0), null)
      assert.equal(pass(0, height + 0.001), null)
      assert.equal(pass(0, -0.01), null)
      const b = target.rotation * radians
      for (const u of [-0.999, 0, 0.999]) {
        const hit = pass(u * opening, height * 0.8)
        assert.ok(hit)
        assert.deepEqual(hit.exit.at, [target.position[0], target.position[2]])
        const dx = hit.next.x - target.position[0],
          dz = hit.next.z - target.position[2]
        near(hit.t, 0.5)
        near(hit.next.y, target.position[1] + target.size[1] * 0.8)
        near(-dx * Math.sin(b) - dz * Math.cos(b), -side * out * u * (target.size[2] + target.border))
        // Beezers adds clearance outside the destination plane.
        assert.ok((dx * Math.cos(b) - dz * Math.sin(b)) * out >= target.size[0] - 1e-9)
        const turn = a - b + (side === out ? Math.PI : 0)
        near(Math.cos(hit.turn), Math.cos(turn))
        near(Math.sin(hit.turn), Math.sin(turn))
      }
    }
  }
})

test('the offline converter fails on unknown geometry, missing definitions and invalid corners', () => {
  const header = 'options\n-set _worldSize 800\nend\n'
  for (const [body, error] of [
    ['arc\nend', /unsupported directive/],
    ['group missing\nend', /unknown definition/],
    ['define cycle\ngroup cycle\nend\nenddef\ngroup cycle\nend', /recursive group/],
    ['mesh\nvertex 1 2 3\nface\nvertices 0 1 2\nendface\nend', /invalid mesh corner/],
    ['box\nposition 0 0 NaN\nrotation 0\nsize 1 2 3\nend', /invalid numeric/],
  ] as const)
    assert.throws(() => compileApocalypse(header + body), error)
})

// The external BZW stays with its owner. Set this variable to run an
// independent, field-by-field check when the source is available locally.
const originalFile = process.env.BEEZERS_APOCALYPSE_SOURCE
if (originalFile)
  test('the supplied BZW regenerates exactly and every source mesh corner matches', () => {
    const text = readFileSync(originalFile, 'utf8')
    assert.deepEqual(encodeApocalypse(text), stock)
    const rows = text.split(/\r?\n/).map((s) => s.split('#')[0].trim().split(/\s+/))
    const vectors = (type: string) =>
      rows.filter(([tag]) => tag === type).map(([, ...values]) => values.map((v) => Number(v) || 0))
    for (const [tag, key] of [
      ['vertex', 'vertices'],
      ['normal', 'normals'],
      ['inside', 'inside'],
    ] as const) {
      const converted = original.flatMap((m) => m[key]).map(([x, y, z]) => [x, -z || 0, y])
      assert.deepEqual(converted, vectors(tag))
    }
    assert.deepEqual(
      original.flatMap((m) => m.uv),
      vectors('texcoord'),
    )
    const faces = original.filter((m) => m.kind === 'mesh').flatMap((m) => m.faces)
    for (const [tag, i] of [
      ['vertices', 0],
      ['normals', 1],
      ['texcoords', 2],
    ] as const)
      assert.deepEqual(
        faces.map((f) => f[i]).filter((a) => a.length),
        vectors(tag),
      )
    assert.deepEqual(
      faces.map((f) => f[3]),
      rows
        .filter(
          ([tag], i) =>
            tag === 'matref' && i > 0 && ['vertices', 'normals', 'texcoords'].includes(rows[i - 1][0]),
        )
        .map((r) => r[1]),
    )
    const solids = source.templates.filter(
      (t) => t.kind === 'box' || t.kind === 'pyramid' || t.kind === 'base',
    )
    assert.equal(solids.length, rows.filter(([key]) => ['box', 'pyramid', 'base'].includes(key)).length)
    for (const { kind, line, vertices } of solids) {
      assert.equal(rows[line - 1][0], kind)
      const values = (key: string) =>
        rows
          .slice(line, line + 8)
          .find((r) => r[0] === key)!
          .slice(1)
          .map(Number)
      const [x, y, z] = values('position')
      const [dx, dy, h] = values('size')
      const angle = (values('rotation')[0] * Math.PI) / 180
      assert.equal(vertices.length, kind === 'pyramid' ? 5 : 8)
      for (const [px, py, pz] of vertices) {
        const apex = kind === 'pyramid' && py > z
        near(Math.abs((px - x) * Math.cos(angle) - (pz + y) * Math.sin(angle)), apex ? 0 : dx)
        near(Math.abs((px - x) * Math.sin(angle) + (pz + y) * Math.cos(angle)), apex ? 0 : dy)
        assert.ok(py === z || py === z + h)
      }
    }
  })
