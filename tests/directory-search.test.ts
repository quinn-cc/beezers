import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { matches, modFields, roomFields, searchIndex } from '../src/client/directory-search.js'
import { loadLobby } from '../src/server/lobby.js'
import { previewRoom } from '../src/server/rooms.js'
import { catalog } from './fixture.js'

const lobby = loadLobby(catalog, 20)
const rooms = [...lobby.servers.values()].map((slot) => previewRoom(catalog, slot))

test('server search combines words across names, codes, mode aliases, rules and required mods', () => {
  const index = searchIndex(rooms, (room) => roomFields(room, true))
  const codes = (query: string) => matches(index, query).map((r) => r.code)
  assert.deepEqual(
    codes('  '),
    rooms.map((r) => r.code),
  )
  assert.deepEqual(codes('XL  harbor BEeZeRs.io ctf'), ['WINDCT'])
  assert.deepEqual(codes('https://beezers.io/?room=WINDCT'), ['WINDCT'])
  assert.deepEqual(codes('moonrise-pass 6.5 BEeZeRS v1.1.0 team shift'), ['LUNAR2'])
  assert.deepEqual(codes('rogue ffa'), ['ROGUE2'])
  assert.deepEqual(codes('apoctf CTF'), ['APOCTF'])
  assert.deepEqual(codes('lunar2 harbor'), [])
})

test('only explicitly published public addresses are searchable', () => {
  const listed = {
    ...rooms[0],
    author: 'Mónica',
    remote: 'https://arena.example.org:8181',
    publicIPs: ['8.8.4.4', '2606:4700:4700::1111', '192.168.1.20'],
    localAddress: '10.0.8.55',
    socket: { remoteAddress: '172.16.5.6' },
  }
  const index = searchIndex([listed], (room) => roomFields(room, true))
  assert.equal(matches(index, 'MONICA arena.example.org:8181 8.8.4.4 2606:4700').length, 1)
  for (const value of ['192.168.1.20', '10.0.8.55', '172.16.5.6', 'beezers.io']) {
    assert.equal(matches(index, value).length, 0, value)
  }
  assert.equal(roomFields({ ...listed, private: true }, true), '')
  assert.ok(!roomFields({ ...rooms[0], remote: 'http://10.0.8.55' }, true).includes('10.0.8.55'))
  assert.ok(!roomFields(rooms[0], false).includes('beezers.io'))
})

test('Mod Bank search includes creator, release, settings, script and digest metadata', () => {
  const items = [...lobby.mods.values()].map((m) => m.info)
  const index = searchIndex(items, modFields)
  const mods = (query: string) => matches(index, query).map((m) => m.id)
  assert.deepEqual(mods('beezers V1.0.0 DECOY lifetime scripted'), ['mirage'])
  assert.deepEqual(mods('shockwave radius'), ['tremors'])
  const moonrise = items.find((m) => m.id === 'moonrise')!
  assert.deepEqual(mods(moonrise.sha256), ['moonrise'])
  assert.deepEqual(mods('mirage no-such-setting'), [])
})
