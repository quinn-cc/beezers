import { deflateRawSync } from 'node:zlib'
import { mapProjection } from '../../src/client/map-projection.js'
import type { ApocalypseWorld } from '../../src/shared/apocalypse.js'
import { mapSchema, type Catalog, type Layout, type Point } from '../../src/shared/content.js'
import { clear, distanceTo, support, world } from '../../src/shared/geometry.js'
import { installedWorlds, type InstalledWorld } from '../../src/shared/installed-worlds.js'
import { BASE_RADIUS, CONTACT_RADIUS, HEIGHT, type Position } from '../../src/shared/types.js'
import { checkLayout } from '../../src/shared/validate.js'
import { sha, type TextureLibrary } from './art.js'
import { all, fail, type Node } from './format.js'
import { gatePairs } from './gates.js'
import { geometry } from './geometry.js'
import { teamCodes, worldOptions, type Warn, type Zone } from './options.js'

// The lobby preview is a bounded drawing made of numeric coordinates.
// It never holds XML, world-authored paths or URLs.
function preview(world: ApocalypseWorld): InstalledWorld['preview'] {
  const { projection } = mapProjection(world.size)
  const paths = { sides: '', roofs: '' }
  const faces = world.faces.filter((f) => f.normal[1] > -0.5 && world.materials[f.material]?.diffuse[3] > 0)
  const stride = Math.max(1, Math.ceil(faces.length / 1500))
  for (let i = 0; i < faces.length; i += stride) {
    const f = faces[i]
    const key = f.normal[1] > 0.5 ? 'roofs' : 'sides'
    if (paths[key].length > 45000 || f.vertices.length > 128) continue
    const points = f.vertices.map(([x, y, z]) =>
      projection(x, z, y)
        .map((n) => Math.round(n * 10) / 10)
        .join(','),
    )
    paths[key] += 'M' + points.join('L') + 'Z'
  }
  return paths
}

function sequence(i: number, base: number) {
  let n = 0,
    f = 1
  for (; i; i = Math.floor(i / base)) {
    f /= base
    n += f * (i % base)
  }
  return n - 0.5
}
const pair = (p: Position): Point => [p.x, p.z]

// Only missing game objectives and randomized sites get generated. Use
// reproducible low-discrepancy points and the same support BVH as the host.
function findSite(
  map: Layout,
  index: number,
  radius: number,
  free: (p: Position) => boolean,
  zone?: Zone,
  roofs = false,
  preferred?: Point,
): Position | undefined {
  const {
    size: [w, h, d],
    position: [x, y, z],
    rotation,
  } = zone ?? {
    position: [0, 0, 0],
    size: [map.size[0] / 2 - radius, roofs ? 120 : 0, map.size[1] / 2 - radius],
    rotation: 0,
  }
  const top = Math.min(120, y + h)
  for (let i = 0; i < 4096; i++) {
    if (i && !w && !d) break
    const n = index * 257 + i
    const p =
      i === 0 && preferred
        ? { x: preferred[0], z: preferred[1] }
        : world(!i && zone ? 0 : sequence(n, 2) * 2 * w, !i && zone ? 0 : sequence(n, 3) * 2 * d, {
            at: [x, z],
            yaw: -rotation,
          })
    const level = support(map, { ...p, y: top })
    if (level < y - 0.01 || level > top + 0.01) continue
    const at = { ...p, y: level }
    if (free(at) && clear(map, at, radius, HEIGHT)) return at
  }
}

export type WorldDescription = {
  id: string
  name: string
  description: string
  textures: Record<string, string>
}
export function convert(
  root: Node,
  info: WorldDescription,
  c: Catalog,
  textures: TextureLibrary,
  warn: Warn,
) {
  if (all(root, 'world').length > 1) fail(root, 'multiple world declarations')
  const opts = worldOptions(root, c, warn)
  const { size, preset } = opts
  const { data, expanded, zones, used } = geometry(root, size, textures, info.textures, warn)
  const gates = gatePairs(root, data.gates)
  const sites = opts.flagSites(zones)
  const active = data.bases.filter((b) => opts.teams.includes(b.color)).sort((a, b) => a.color - b.color)
  if (active.length !== data.bases.length)
    warn(root, 'Disabled teams do not own bases. Their solid platforms remain.')
  const colors = active.map((b) => b.color)
  if (new Set(colors).size !== colors.length) fail(root, 'only one active base per team is supported')
  opts.configureTeams(colors)
  if (active.length === 1) warn(root, 'Single team base is scenery only. Generated neutral spawn anchors.')
  const assigned = active.length >= 2
  const codes = assigned
    ? colors
    : opts.teams.length >= 2
      ? opts.teams.slice(0, preset.mode === 'solo' ? 2 : 4)
      : [1, 2]
  const lineup = codes.map((color) => {
    const code = teamCodes[color]
    return Object.values(c.teams).find((t) => t.code === code)?.id ?? fail(root, 'missing team ' + code)
  })
  const entry: InstalledWorld = {
    packed: deflateRawSync(JSON.stringify(data), { level: 9 }).toString('base64'),
    preset,
    preview: preview(expanded),
  }
  const surface = 'bzw-' + sha(JSON.stringify(entry))
  // Build-time only. mapSchema and the BVH accept exactly the same
  // content-addressed entry that will be embedded in the finished build.
  Object.assign(installedWorlds, { [surface]: entry })
  const map: Layout = {
    id: info.id,
    name: info.name,
    description: info.description,
    order: 90,
    size: [size, size],
    surface,
    style: c.maps.windward?.style ?? Object.values(c.maps)[0].style,
    lineup,
    bases: [],
    blocks: [],
    beacons: [],
    relay: [0, 0],
    gates,
    pads: [],
    pickups: [],
    balancedPickups: false,
    respawnSpread: 'world',
    gravity: preset.world?.gravity ?? 9.8,
  }
  if (assigned) {
    map.bases = active.map((b) => [b.position[0], b.position[2]])
    map.basePlatforms = active.map((b) => ({
      floor: b.position[1] + b.size[1],
      yaw: -b.rotation % 360,
      size: [b.size[0] * 2, b.size[2] * 2],
    }))
  } else {
    for (let i = 0; i < lineup.length; i++) {
      const offset = size * 0.28
      const choices: Point[] = [
        [0, offset],
        [0, -offset],
        [offset, 0],
        [-offset, 0],
      ]
      const p = findSite(
        map,
        i + 1,
        BASE_RADIUS,
        (p) => map.bases.every((b) => distanceTo(p, b) >= 2 * BASE_RADIUS),
        undefined,
        false,
        choices[i],
      )
      if (!p) fail(root, 'no open ground for neutral spawn anchors')
      map.bases.push(pair(p))
    }
  }
  const objective = findSite(
    map,
    7,
    CONTACT_RADIUS,
    (p) => map.bases.every((b) => distanceTo(p, b) >= BASE_RADIUS),
    undefined,
    false,
    [0, 0],
  )
  if (!objective) fail(root, 'no clear ground for the relay and beacon')
  map.relay = pair(objective)
  map.beacons = [map.relay]
  // Fixed zones take priority over less constrained sites.
  sites.sort((a, b) => Number(!a.zone) - Number(!b.zone))
  for (const [i, { pool, zone }] of sites.entries()) {
    const p = findSite(
      map,
      i + 1,
      CONTACT_RADIUS,
      (p) =>
        (zone || map.bases.every((b) => distanceTo(p, b) > BASE_RADIUS)) &&
        map.pickups.every(
          (q) => Math.abs((q.floor ?? 0) - p.y) > HEIGHT || distanceTo(p, q.at) > 2 * CONTACT_RADIUS,
        ),
      zone,
      opts.onBuildings,
    )
    if (!p) fail(zone?.node ?? root, 'no valid location for pickup ' + (i + 1))
    map.pickups.push({ at: pair(p), floor: p.y, pool, cooldown: 8, ...(zone ? { fixed: true } : {}) })
  }
  const parsed = mapSchema.parse(map)
  checkLayout(parsed, c.flags)
  return {
    map: parsed,
    entry,
    surface,
    used,
    counts: {
      meshes: expanded.meshes.length,
      faces: expanded.faces.length,
      bases: active.length,
      gates: data.gates.length,
      zones: zones.length,
      pickups: sites.length,
    },
  }
}
