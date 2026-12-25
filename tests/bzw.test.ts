import assert from 'node:assert/strict'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { importWorlds } from '../scripts/import-bzw.js'
import { sha } from '../scripts/bzw/art.js'
import { importedGeometry } from '../src/client/render/imported-terrain.js'
import { newRules } from '../src/client/join.js'
import { defaultPrefs } from '../src/client/profile.js'
import { loadCatalog, quickRules } from '../src/server/catalog.js'
import { loadLobby } from '../src/server/lobby.js'
import { Match } from '../src/server/match.js'
import { cast, support, travelGate } from '../src/shared/geometry.js'
import { installedWorld } from '../src/shared/installed-worlds.js'
import { pos } from '../src/shared/types.js'
import { worldMesh } from '../src/shared/world-mesh.js'

// Two small, original maps. Exercise the full converter and the same rules,
// collision, gate traversal and texture coordinates that are used at runtime.
const orchard = `world
 name Orchard
 size 80
end
options
 -c -mp 0,4,4,0,0,4 -j +r -ms 4 +f GM{2} +f L -sl L 3 +s 2 -set _shotSpeed 115
end
base
 color 1
 position -54 0 0
 size 6 7 1
 rotation 30
end
base
 color 2
 position 54 0 0
 size 6 7 1
end
zone
 position 0 0 8
 size 1 1 0
 zoneflag SW 1
end
box
 size 5 5 8
end
pyramid
 position -18 -22 0
 size 8 10 5
end
teleporter east
 position 0 43 0
 size .5 4 10
end
teleporter west
 position 0 -43 0
 size .5 4 10
end
link
 from east:f
 to west:b
end
link
 from west:b
 to east:f
end
`
const deck = `# Title: Elevated Court
options
 -offa -ms 2 -fb
 +f SW{2} -f GM +s 1
 -set _gravity -11
 -password do-not-export
end
world
 size 90
end
texturematrix
 name Offset
 fixedshift 0.25 0.5
 fixedscale 2 3
 fixedcenter 0 0
 fixedspin 90
end
material
 name Tile
 texture courtyard.png
 texmat Offset
 diffuse 1 1 1 1
end
define pod
 box
  size 6 4 11
  matref Tile
 end
enddef
group pod
 shift 22 12 0
end
group pod
 shift -22 -12 0
end
mesh
 vertex -10 0 0
 vertex -8 0 0
 vertex -8 0 4
 texcoord 0.25 0.5
 texcoord 0.25 2.5
 texcoord 1 1
 face
  vertices 0 1 2
  texcoords 0 1 2
  matref Tile
  shootthrough
 endface
end
`

function setup(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), 'beezers-bzw-'))
  t.after(() => rmSync(repo, { force: true, recursive: true }))
  const input = join(repo, 'maps'),
    textures = join(repo, 'textures'),
    content = join(repo, 'content')
  const registry = 'src/shared/maps/imported.json'
  for (const dir of [input, textures, join(repo, 'src/shared/maps')]) mkdirSync(dir, { recursive: true })
  cpSync('content', content, { recursive: true })
  copyFileSync(registry, join(repo, registry))
  function write(name: string, body: string, info?: object) {
    writeFileSync(join(input, name), body)
    if (info) writeFileSync(join(input, name + '.json'), JSON.stringify(info))
  }
  return { repo, input, textures, content, write, registry: join(repo, registry) }
}

test('install BZW maps with separate surfaces, public rooms, matching local rules and the original texture bytes', (t) => {
  const { repo, input, textures, content, write, registry } = setup(t)
  write('Field.bzw', orchard, { name: 'Orchard Field', author: 'Test Author', license: 'CC0' })
  write('Deck.bzw', deck, { textures: { 'courtyard.png': 'courtyard.webp' } })
  const raster = readFileSync('public/art/limestone.webp')
  writeFileSync(join(textures, 'courtyard.webp'), raster)
  const {
    reports: [court, field],
  } = importWorlds({ input, textures, lobby: true, install: true }, repo)
  assert.equal(field.name, 'Orchard Field')
  assert.equal(field.author, 'Test Author')
  assert.equal(field.license, 'CC0')
  assert.equal(field.sha256, sha(orchard))
  assert.equal(court.name, 'Elevated Court')
  assert.equal(court.textures.length, 1)
  assert.equal(court.textures[0].sha256, sha(raster))
  assert.deepEqual(readFileSync(join(repo, 'public/art/bzw', court.textures[0].output)), raster)
  assert.ok(court.warnings.some((w) => w.includes('-password')))
  assert.doesNotMatch(JSON.stringify(court), /do-not-export/)
  assert.notEqual(court.surface, field.surface)
  const saved = JSON.parse(readFileSync(registry, 'utf8'))
  for (const { surface, id } of [court, field]) {
    assert.equal(surface, 'bzw-' + sha(JSON.stringify(saved[surface])))
    assert.deepEqual(saved[surface], installedWorld(surface))
    assert.ok(existsSync(join(content, 'imports', id + '.json')))
  }
  assert.equal(installedWorld('constructor'), undefined)
  assert.equal(installedWorld('bzw-' + '0'.repeat(64)), undefined)
  const { catalog, limits } = loadCatalog(content)
  const rooms = Array.from(loadLobby(catalog, limits.rooms, content).servers.values())
  const map = catalog.maps[field.id],
    other = catalog.maps[court.id]
  const room = rooms.find((s) => s.rules.map === field.id)!
  assert.equal(room.author, 'Test Author')
  assert.equal(room.rules.fill, 0)
  assert.equal(room.rules.mode, 'capture')
  assert.equal(room.rules.maxPerTeam, 4)
  assert.equal(room.rules.capacity, 8)
  assert.equal(rooms.find((s) => s.rules.map === court.id)?.rules.mode, 'solo')
  assert.equal(new Set(rooms.map((s) => s.code)).size, rooms.length)
  const local = quickRules(catalog, map.id, 'capture', 10)
  const custom = newRules({ ...defaultPrefs(catalog), map: map.id, mode: 'capture' }, catalog)
  for (const rules of [room.rules, local, custom]) {
    assert.equal(rules.world?.slots, 4)
    assert.equal(rules.world?.shotSpeed, 115)
    assert.equal(rules.jump, true)
    assert.equal(rules.ricochet, true)
    assert.equal(rules.flagSettings?.laser?.charges, 3)
    assert.equal(rules.goal, 0)
  }
  const game = new Match(catalog, room.rules, 42)
  assert.equal(game.frame.pickups.length, 6)
  assert.equal(map.pickups.filter((p) => p.pool?.length === 1 && p.pool[0] === 'guided-missile').length, 2)
  const sw = map.pickups.find((p) => p.pool?.length === 1 && p.pool[0] === 'shock-wave')
  assert.deepEqual(sw?.at, [0, 0])
  assert.equal(sw?.floor, 8)
  assert.equal(map.respawnSpread, 'world')
  assert.ok(sw?.fixed)
  const pinned = map.pickups.indexOf(sw)
  const free = game.frame.pickups.filter((p) => !map.pickups[p.id].fixed)
  game.flags.reset()
  const placed = game.frame.pickups.find((p) => p.id === pinned)!
  assert.deepEqual([placed.x, placed.z, placed.y], [0, 0, 8])
  assert.ok(free.some((p) => game.frame.pickups.find((q) => q.id === p.id)?.x !== p.x))
  assert.deepEqual(map.size, [160, 160])
  assert.deepEqual(map.bases, [
    [-54, 0],
    [54, 0],
  ])
  assert.ok(Math.abs(map.basePlatforms![0].yaw! + 30) < 1e-6)
  assert.equal(support(map, pos(0, 0, 100)), 8)
  assert.ok(cast(map, pos(-12, 0, 2), pos(12, 0, 2), 0, 'shot'))
  const exit = travelGate(map, pos(3, -43, 1), pos(-3, -43, 1), 0.1)
  assert.ok(exit && Math.abs(exit.next.z - 43) < 1e-5)
  assert.equal(travelGate(map, pos(-3, -43, 1), pos(3, -43, 1), 0.1), null)
  assert.equal(quickRules(catalog, other.id, 'solo', 10).world?.gravity, 11)
  assert.equal(other.pickups.length, 3)
  assert.ok(other.pickups.every((p) => p.pool && !p.pool.includes('guided-missile')))
  assert.equal(support(other, pos(0, 0, 100)), 0)
  for (const sign of [1, -1]) assert.equal(support(other, pos(22 * sign, -12 * sign, 100)), 11)
  assert.equal(support(map, pos(0, 0, 100)), 8)
  const mesh = worldMesh(court.surface)
  const face = mesh.faces.find((f) => f.kind === 'mesh')!
  assert.ok(face.shootThrough && !face.driveThrough)
  const from = pos(-8.5, -1, 1),
    to = pos(-8.5, 1, 1)
  assert.equal(cast(other, from, to, 0, 'shot'), null)
  assert.ok(cast(other, from, to) || cast(other, to, from))
  const geometry = importedGeometry([face], mesh.textureMatrices.Offset)
  const uv = geometry.getAttribute('uv')
  assert.equal(uv.getX(0), 0)
  assert.equal(uv.getY(0), 0)
  assert.ok(Math.abs(uv.getX(1) - 1) < 1e-6 && Math.abs(uv.getY(1)) < 1e-6)
  geometry.dispose()
  assert.throws(() => importWorlds({ input, textures, install: true }, repo), /already exists/)
})

test('failed BZW batches leave the registry, lobby and installed maps alone', (t) => {
  const { repo, input, content, textures, write, registry } = setup(t)
  const lobby = join(content, 'lobby.json')
  const before = [readFileSync(lobby), readFileSync(registry), readdirSync(join(content, 'maps'))]
  write('A.bzw', orchard)
  write('B.bzw', deck)
  const run = () => importWorlds({ input, textures, install: true, lobby: true }, repo)
  assert.throws(run, /missing local texture/)
  write('B.bzw', deck.replace('courtyard.png', '../courtyard.webp'))
  assert.throws(run, /invalid texture reference/)
  write('B.bzw', deck.replace('courtyard.png', 'https://example.invalid/art/courtyard.png'))
  assert.throws(run, /missing local texture/)
  if (process.platform !== 'win32') {
    symlinkSync(lobby, join(textures, 'courtyard.png'))
    assert.throws(run, /missing local texture/)
  }
  write('B.bzw', orchard.replace('to west:b', 'to west'))
  assert.throws(run, /random teleporter destinations/)
  assert.deepEqual([readFileSync(lobby), readFileSync(registry), readdirSync(join(content, 'maps'))], before)
  assert.ok(!existsSync(join(content, 'imports')))
})

test('BZW preview writes a separate overlay with deterministic room codes', (t) => {
  const { repo, input, content, write } = setup(t)
  write('preview.BZW', '# Author: Preview\n# Description: A field\n' + orchard)
  const before = readFileSync(join(content, 'lobby.json'))
  const one = importWorlds({ input, lobby: true }, repo),
    two = importWorlds({ input, lobby: true }, repo)
  assert.notEqual(one.target, two.target)
  assert.deepEqual(one.reports, two.reports)
  assert.equal(one.reports[0].author, 'Preview')
  assert.equal(one.reports[0].description, 'A field')
  assert.equal(one.reports[0].name, 'Orchard')
  assert.deepEqual(
    readFileSync(join(one.target, 'content/lobby.json')),
    readFileSync(join(two.target, 'content/lobby.json')),
  )
  assert.deepEqual(readFileSync(join(content, 'lobby.json')), before)
  assert.throws(() => importWorlds({ input, output: one.target }, repo), /EEXIST/)
})
