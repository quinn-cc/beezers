import { Rooms } from 'sky:rooms'
import { catalog, limits, commands, policy, version } from 'sky:content'
import { randomBytes } from './port.js'

const library = {
  start: performance.now(),
  options: {},
  extensions: new Map(),
  ownerName: 'SkyTreads',
  definitions: commands,
  policy: () => structuredClone(policy),
}
const rooms = new Rooms(catalog, limits, library)
const publicData = {
  ...catalog,
  maps: Object.fromEntries(
    Object.entries(catalog.maps).map(([id, map]) => [
      id,
      { ...map, pickups: map.pickups.map(({ at, cooldown, floor }) => ({ at, cooldown, floor })) },
    ]),
  ),
}

class Peer {
  readyState = 1
  bufferedAmount = 0
  listeners = {}
  constructor(port) {
    this.port = port
    port.onmessage = (e) => {
      const packet = e.data
      if (packet === null) return this.close()
      if (packet.pong !== undefined) {
        this.listeners.pong?.(packet.pong)
        return
      }
      if (typeof packet !== 'string' || packet.length > 4096) {
        this.close()
        return
      }
      this.listeners.message?.(packet, false)
    }
    port.onmessageerror = () => this.close()
  }
  on(name, listener) {
    this.listeners[name] = listener
  }
  send(payload) {
    this.port.postMessage(payload)
  }
  ping(payload) {
    this.port.postMessage({ ping: payload })
  }
  terminate() {
    this.close()
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.port.postMessage(null)
    this.port.close()
    this.listeners.close?.()
  }
}
let serial = 0
function attach(parent) {
  parent.onmessage = ({ data, ports }) => {
    const port = ports[0]
    if (!port) return
    if (data === '/arena') {
      const slot = ++serial
      // IDs are scoped to a single session and expose no network information.
      const peer = new Peer(port)
      rooms.connect(peer, {
        address: '192.0.2.' + ((slot % 253) + 1),
        hostname: 'seat-' + slot + '.invalid',
        secure: false,
        account: randomBytes(8).toString(),
      })
      port.postMessage({ ready: true })
      return
    }
    let value,
      status = 200
    if (data === '/api/catalog') value = publicData
    else if (data === '/health')
      value = {
        status: 'up',
        revision: catalog.revision,
        protocol: version,
        hz: 60,
        rooms: rooms.rooms.size,
        clients: rooms.clients.size,
      }
    else if (data === '/api/rooms') value = rooms.list()
    else if (data.startsWith('/api/rooms/')) {
      const room = rooms.rooms.get(data.slice(11).toUpperCase())
      if (room?.joinable) value = room.info()
    }
    if (!value) {
      value = { message: 'Room not found' }
      status = 404
    }
    port.postMessage({ status, value })
    port.close()
  }
}
if ('onconnect' in self) self.onconnect = (event) => attach(event.ports[0])
else attach(self)
