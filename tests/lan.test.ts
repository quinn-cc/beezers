import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { advertise, discoverLan } from '../src/server/beacon.js'
import { gameAddress, privateIP } from '../src/shared/lan.js'
import { PROTOCOL } from '../src/shared/types.js'
import { setup, pilot } from './network-fixture.js'
import { catalog } from './fixture.js'

const loop = [{ address: '127.0.0.1', netmask: '255.0.0.0' }]
test('LAN discovery gets only a Beezers announcement on a private loopback multicast channel', async (t) => {
  const beacon = await advertise(loop, 4661, () => ({ rooms: 3, players: 8 }), { port: 0, label: 'Acorn' })
  t.after(() => beacon.close())
  const found = await discoverLan(loop, { port: beacon.port, duration: 230 })
  assert.deepEqual(found, [
    { name: 'Acorn', url: 'http://127.0.0.1:4661', players: 8, rooms: 3, protocol: PROTOCOL },
  ])
})
test('explicit LAN sharing reaches the same browser and WebSocket service, stops independently and rejects cross-origin changes', async (t) => {
  const { host, base, join } = await setup({
    lan: { links: () => [{ address: '127.0.0.2', netmask: '255.0.0.0' }], multicastPort: 0 },
  })
  t.after(() => host.close())
  const post = (body: object, origin = base) =>
    fetch(base + '/api/lan', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json', 'X-Beezers': 'lan' },
      body: JSON.stringify(body),
    })
  const local = await join({ ...pilot, action: 'create', lobby: true, rules: catalog.defaults })
  const { state } = await local.next('lobby')
  const share = { kind: 'share', address: '127.0.0.2' }
  assert.equal((await post(share, 'https://unrelated.example')).status, 403)
  assert.equal((await post({ ...share, address: '0.0.0.0' })).status, 400)
  assert.equal((await post({ kind: 'status' }).then((r) => r.json())).sharing, false)
  const shared = await post(share).then((r) => r.json())
  assert.equal(shared.sharing, true)
  assert.equal(shared.addresses.length, 1)
  const address = shared.addresses[0]
  assert.equal((await fetch(address + '/health').then((r) => r.json())).rooms, 1)
  assert.equal((await post(share)).status, 409)
  const remote = new WebSocket(address.replace(/^http/, 'ws') + '/arena')
  await once(remote, 'open')
  remote.send(JSON.stringify({ ...pilot, name: 'Other', action: 'join', code: state.code }))
  await local.next('lobby', (p) => p.state.members.length === 2)
  const closed = once(remote, 'close')
  assert.equal((await post({ kind: 'stop' }).then((r) => r.json())).sharing, false)
  await closed
  await local.next('lobby', (p) => p.state.members.length === 1)
  assert.equal(host.rooms.rooms.size, 1)
  await assert.rejects(() => fetch(address + '/health'))
  local.send({ op: 'lobby', action: { kind: 'start' } })
  assert.equal((await local.next('welcome')).code, state.code)
})
test('server selection supports local addresses, HTTPS servers and invitations without passing credentials or unknown queries', () => {
  assert.deepEqual(gameAddress('192.168.111.2'), { url: 'http://192.168.111.2:4173', code: '' })
  assert.equal(gameAddress('10.0.0.4:5050').url, 'http://10.0.0.4:5050')
  assert.equal(gameAddress('beezers.local').url, 'http://beezers.local:4173')
  assert.equal(gameAddress('play.example.org').url, 'https://play.example.org')
  assert.deepEqual(gameAddress('https://games.example.org/?room=a2cd3g&other=1'), {
    url: 'https://games.example.org',
    code: 'A2CD3G',
  })
  assert(!privateIP('172.32.0.1'))
  assert(privateIP('172.16.4.7'))
  assert(!privateIP('192.168.1234.1'))
  for (const value of [
    'https://pilot:pass@host',
    'file:///Users',
    'javascript:alert(1)',
    'https://example.org/api/other',
    'https://example.org/?room=xyz',
    'data:text/plain,abc',
    '',
  ])
    assert.throws(() => gameAddress(value))
})
