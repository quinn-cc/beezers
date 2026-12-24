import { hardware, material } from './gpu/finishes.js'
import * as THREE from 'three'
import type { Layout, Point } from '../../shared/content.js'
import { randomSeed, TAU, world, clear } from '../../shared/geometry.js'
import type { Arena } from '../../shared/types.js'
import { Batch, stone, texture, transform } from './shapes.js'
import { crests } from './pennant.js'
import { wayfinding } from './wayfinding.js'
import { ground } from './ground.js'
import { bedAt, waterline } from '../../shared/wetlands.js'
import { Tide } from './gpu/spray.js'
import type { Sky } from './sky.js'
import { towerTeamFlags } from './apocalypse-team-flags.js'
import { importedTerrain } from './imported-terrain.js'
import { lightCitadel } from './apocalypse-windows.js'
import { apocalypseWorld } from './apocalypse.js'
import { Masonry } from './masonry.js'
import { grove, Planting } from './landscape.js'

const padColors = { lift: '#20dafa', sprint: '#ffa62d', repair: '#51dc80', wash: '#dc72ff' }
function padSurface(map: Layout, arena: Arena) {
  const g = new THREE.Group()
  const textures = new Map<string, THREE.MeshStandardMaterial>()
  const make = (kind: string, color: string) => {
    if (textures.has(kind)) return textures.get(kind)!
    const map = texture(256, 256, (c) => {
      const ring = (r: number, fill: string) => {
        c.fillStyle = fill
        c.beginPath()
        c.arc(128, 128, r, 0, TAU)
        c.fill()
      }
      ring(127, '#142445')
      ring(121, color)
      ring(108, '#18314c')
      ring(98, '#274665')
      c.translate(128, 128)
      for (let i = 0; i < 16; i++) {
        c.rotate(Math.PI / 8)
        c.fillStyle = i % 2 ? '#162641' : '#ffffdb'
        c.fillRect(-6, -123, 12, 8)
      }
      c.fillStyle = color
      if (kind === 'sprint' || kind === 'lift') {
        for (const dy of [-21, 23]) {
          c.save()
          c.translate(0, dy)
          c.fill(new Path2D('M-60 4L0-29L60 4V30L0-2L-60 30Z'))
          c.restore()
        }
      } else if (kind === 'repair') {
        c.fillRect(-19, -64, 38, 128)
        c.fillRect(-64, -19, 128, 38)
      } else if (kind === 'wash') {
        c.fill(new Path2D('M0-74Q17-21 51 6Q-1 111-51 6Q-17-21 0-74Z'))
      } else {
        c.scale(1.42, 1.42)
        c.translate(-50, -50)
        c.fill(new Path2D(crests.diamond))
      }
    })
    const mat = material('bronze', {
      map,
      vertexColors: false,
      metalness: 0.52,
      emissiveMap: map,
      emissive: '#898989',
      alphaTest: 0.47,
    })
    textures.set(kind, mat)
    return mat
  }
  function add(p: Point, r: number, kind: string, color: string) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * r, 2 * r), make(kind, color))
    m.receiveShadow = true
    m.rotation.x = -Math.PI / 2
    m.rotation.z = Math.atan2(-p[0], p[1])
    m.position.set(p[0], 0.022, p[1])
    g.add(m)
  }
  for (const p of map.pads) add(p.at, p.radius, p.kind, padColors[p.kind])
  if (arena.rules.mode === 'relay') for (const a of map.beacons) add(a, 4.25, 'beacon', '#ffcc3c')
  return g
}

function outskirts(root: THREE.Group, map: Layout, low: boolean) {
  const rng = randomSeed(8359)
  const { biome, cliff, grass } = map.style
  const tree = new Batch(),
    cliffs = new Batch()
  const p = new THREE.Vector3()
  for (let i = 0; i < 4; i++) {
    const length = map.size[i % 2],
      edge = map.size[1 - (i % 2)] * 0.5
    const rotation = transform([0, 0, 0], [1, 1, 1], [0, i * Math.PI * 0.5, 0])
    for (let j = 0; j < Math.ceil(length / 21); j++) {
      const side = j * 21 - length / 2
      const depth = edge + 6 + rng() * 4.8
      const y = rng() * 2 - 1.58
      p.set(side, y, depth).applyMatrix4(rotation)
      cliffs.add(
        stone(1),
        biome === 'mesa' ? cliff : grass,
        transform([p.x, p.y - 9.1, p.z], [30, 20, 21], [0, i * Math.PI * 0.5, 0]),
        0.32,
        true,
      )
      if (biome === 'mesa') {
        for (let k = 0; k < 4; k++) {
          p.set(side + rng() * 10, -5, depth + 9 + rng() * 9).applyMatrix4(rotation)
          const s = 9 + rng() * 8,
            h = 17 + rng() * 20
          cliffs.cylinder(
            k % 2 ? '#bf7156' : '#cf8266',
            [p.x, -10 + h * 0.5, p.z],
            [s, h, s],
            8,
            [0, rng() * TAU, 0.045],
            0.74,
            true,
          )
          cliffs.cylinder('#dfa071', [p.x, h - 10, p.z], [s * 0.79, 1.33, s * 0.79], 8, undefined, 0.94, true)
        }
        continue
      }
      // Leave gaps in the tree line for views across the valley.
      if (rng() < 0.28) continue
      const n = 1 + Math.floor(rng() * (low ? 1.6 : 3.5))
      for (let k = 0; k < n; k++) {
        p.set(side + rng() * 14 - 7, -1, depth + rng() * 9 - 3).applyMatrix4(rotation)
        grove(tree, p.x, y - 1, p.z, 6 + rng() * 14, rng, biome)
      }
    }
  }
  root.add(hardware(cliffs, 'sandstone', low, false))
  if (tree.count) root.add(hardware(tree, 'leaves', low, false))
}

function banks(map: Layout, root: THREE.Group, garden: Planting, low: boolean) {
  const random = randomSeed(85216)
  const stonework = new Batch(),
    rushes = new Batch()
  const stoneColors = ['#8c8170', '#87715b', '#897967', '#bba88a', '#696855', '#565843']
  const sample = { water: 0, mud: 0 }
  const limit = low ? 65 : 196
  let count = 0
  for (let i = 0; i < 9200 && count < limit; i++) {
    const x = (random() - 0.5) * map.size[0],
      z = (random() - 0.5) * map.size[1]
    if (Math.min(Math.abs(x), Math.abs(z)) < 9.8) continue
    const bed = bedAt(map, x, z, sample)
    if (bed.water < 0.018 || bed.water > 0.66 || !clear(map, { x, y: 0, z }, 1.7, 1.3)) continue
    if (map.pads.some((p) => (p.at[0] - x) ** 2 + (p.at[1] - z) ** 2 < (p.radius + 2) ** 2)) continue
    count++
    const y = waterline(bed)
    const patch = random() > 0.39
    if (patch) {
      const h = 0.5 + random() * 0.64
      garden.patch(x, y - 0.1, z, 1.04 + random() * 1.38, low ? 8 : 21, h * 0.81, '#b0954e')
      const stems = low ? 1 : 4
      for (let j = 0; j < stems; j++) {
        const px = x + random() * 1.1 - 0.55,
          pz = z + random() * 1.1 - 0.55,
          ht = h * (0.74 + random() * 0.32)
        const tilt = 0.33 * (random() - 0.5)
        rushes.cylinder(
          '#6a7336',
          [px, y + ht * 0.5 - 0.086, pz],
          [0.029, ht + 0.21, 0.029],
          4,
          [0, 0, tilt],
          0.56,
        )
        rushes.cylinder(
          j % 2 ? '#6e431d' : '#ab6929',
          [px - Math.sin(tilt) * ht * 0.54, y + ht, pz],
          [0.058, 0.19, 0.058],
          5,
          [0, 0, tilt],
          0.83,
        )
      }
    }
    const size = 0.14 + random() * 0.43
    const n = low ? 2 : 5 + Math.floor(random() * 5)
    for (let j = 0; j < n; j++) {
      const px = x + (random() - 0.5) * 3.2,
        pz = z + (random() - 0.5) * 3.2
      const r = size * (0.17 + random() ** 2 * 1.08)
      const height = waterline(bedAt(map, px, pz, sample))
      stonework.add(
        stone(),
        stoneColors[Math.floor(random() * stoneColors.length)],
        transform(
          [px, height - 0.019, pz],
          [r * 1.36, r * 0.68, r],
          [random() * 0.4, random() * TAU, random() * 0.37],
        ),
        0.3,
        true,
      )
    }
  }
  for (const [batch, kind] of [
    [stonework, 'sandstone'],
    [rushes, 'leaves'],
  ] as const) {
    if (!batch.count) continue
    const mesh = hardware(batch, kind, low, false)
    mesh.receiveShadow = true
    root.add(mesh)
  }
}

export function terrain(arena: Arena, low: boolean, sky: Sky, clock: THREE.IUniform<number> = { value: 0 }) {
  const { map } = arena
  const gothic = map.style.architecture === 'gothic'
  const region = map.style.biome
  const root = new THREE.Group()
  const tide = map.wetlands?.length ? new Tide(arena) : undefined
  if (tide) root.add(tide.mesh)
  const stonework = new Masonry(map),
    garden = new Planting(12732)
  if (map.surface === 'apocalypse') {
    apocalypseWorld(root, arena, low)
    lightCitadel(root, stonework.openings, sky, low)
    return Object.assign(root, {
      openings: stonework.openings,
      tide,
      teamFlags: towerTeamFlags(root, arena, low),
    })
  }
  if (map.surface) {
    importedTerrain(root, map, map.surface, low)
    return Object.assign(root, { openings: stonework.openings, tide, teamFlags: undefined })
  }
  root.add(ground(map, low, tide), padSurface(map, arena), wayfinding(arena, low, clock))
  const rng = randomSeed(618)
  for (const block of map.blocks) {
    stonework.block(block)
    if (block.floor > 0 || region === 'alpine' || region === 'mesa') continue
    const n = low ? 2 : 7
    for (let j = 0; j < n; j++) {
      const side = j % 2 ? 1 : -1
      const { x, z } = world(side * (block.size[0] * 0.5 + 0.48), block.size[1] * (rng() - 0.5), block)
      if (map.wetlands && bedAt(map, x, z).water > 0.17) continue
      garden.patch(
        x,
        0,
        z,
        0.8 + rng() * 0.73,
        low ? 8 : 32,
        0.46 + rng() * 0.34,
        gothic ? '#b48c9c' : region === 'blossom' ? '#ff99a1' : '#ffd73e',
      )
    }
  }
  if (!low && (region === 'coast' || region === 'blossom')) {
    for (let j = 0; j < 312; j++) {
      const x = (rng() - 0.5) * map.size[0],
        z = (rng() - 0.5) * map.size[1]
      if (Math.min(Math.abs(x), Math.abs(z)) < 9.8) continue
      if (map.wetlands && bedAt(map, x, z).water > 0.03) continue
      garden.patch(
        x,
        0,
        z,
        0.78 + rng() * 1.2,
        10,
        0.18 + rng() * 0.295,
        gothic ? '#b7adc7' : j % 3 ? '#ffeeac' : '#ed9c6d',
      )
    }
  }
  stonework.boundary()
  stonework.add(root, low, sky)
  if (tide) banks(map, root, garden, low)
  garden.add(root, low)
  outskirts(root, map, low)
  return Object.assign(root, { openings: stonework.openings, tide, teamFlags: undefined })
}
