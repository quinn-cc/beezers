import { MatchStream, opening, type Welcome } from '../../src/client/match-stream.js'
import { waitingRoom } from '../../src/client/join.js'
import { tr } from '../../src/client/i18n.js'
import { WebSocket } from 'ws'
import { gameHeaders, type AccountEndpoint } from './signin.js'
import { discover } from './discovery.js'
import { decode } from '../../src/shared/wire.js'
import type { Catalog } from '../../src/shared/content.js'
import type {
  ServerPacket,
  WaitingRoom,
  JoinRequest,
  ClientPacket,
  BattleReport,
  CommandIndex,
} from '../../src/shared/types.js'
import { content, bundled, home } from './platform.js'
import { resolve } from 'node:path'
import { selectedCatalog } from './mods.js'

export type { Welcome }
export { requestFor } from '../../src/client/join.js'
export function endpoint(server?: string) {
  return discover(server, {
    content,
    root: bundled ? resolve(home, 'web') : resolve('dist/web'),
    bundledWorker: bundled ? resolve(home, 'mod-worker.cjs') : undefined,
  })
}
export type Endpoint = Awaited<ReturnType<typeof endpoint>> & AccountEndpoint
export class Room extends MatchStream {
  private lastPing = -Infinity
  readonly reports: BattleReport[] = []
  readonly notices: ServerPacket[] = []
  ended = ''
  commands?: CommandIndex
  constructor(
    private socket: WebSocket,
    catalog: Catalog,
    hello: Welcome,
  ) {
    super(catalog, hello, (p) => this.send(p))
    this.commands = hello.console
    this.onReports = (_, reports) => {
      if (!reports?.length) return
      this.reports.push(...reports)
      if (this.reports.length > 300) this.reports.splice(0, this.reports.length - 300)
    }
  }
  send(p: ClientPacket) {
    if (this.hello.entry && p.op !== 'lobby') return
    if (this.socket.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 65536)
      this.socket.send(JSON.stringify(p))
  }
  receive(p: ServerPacket) {
    if (this.accept(p, performance.now())) {
      if (p.op === 'welcome') this.commands = p.console
      return
    }
    if (p.op === 'commands') this.commands = p
    else if (p.op === 'depart') this.ended = p.reason
    else {
      if (this.notices.length >= 100) this.notices.shift()
      this.notices.push(p)
    }
  }
  pingNow() {
    const time = performance.now()
    if (time - this.lastPing > 1800) {
      this.lastPing = time
      this.send({ op: 'ping', time })
    }
  }
  leave() {
    this.socket.close()
  }
}
export async function connect(
  e: Endpoint,
  req: JoinRequest,
  signal?: AbortSignal,
  waiting?: (lobby: WaitingRoom) => void,
) {
  const catalog = selectedCatalog(e.catalog, req.mods)
  return new Promise<Room>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(tr('Join cancelled')))
      return
    }
    const socket = new WebSocket(e.url.replace(/^http/, 'ws') + '/arena', {
      headers: gameHeaders(e),
      maxPayload: 2_097_152,
      perMessageDeflate: false,
    })
    socket.binaryType = 'arraybuffer'
    let room: Room | undefined
    const fail = (reason: string) => {
      clearTimeout(timer)
      if (room) room.ended ||= reason
      else reject(new Error(reason))
      socket.close()
    }
    const timer = setTimeout(() => fail(tr('Server did not answer')), 9000)
    const cancel = () => fail(tr('Join cancelled'))
    signal?.addEventListener('abort', cancel, { once: true })
    socket.on('close', () => signal?.removeEventListener('abort', cancel))
    socket.on('open', () => socket.send(JSON.stringify(req)))
    socket.on('error', (err) => fail(err.message))
    socket.on('close', () => fail(tr('Connection closed')))
    socket.on('message', (msg, binary) => {
      try {
        const p = decode(binary ? (msg as ArrayBuffer) : msg.toString())
        if (room) return room.receive(p)
        const hello = opening(p, !!waiting)
        if (hello) {
          clearTimeout(timer)
          signal?.removeEventListener('abort', cancel)
          room = new Room(socket, catalog, hello)
          resolve(room)
        } else if (p.op === 'error') fail(p.message)
        else if (p.op === 'depart') fail(p.reason)
        else if (p.op === 'lobby' || p.op === 'teams') {
          clearTimeout(timer)
          waitingRoom(socket, p, req.team, waiting)
        }
      } catch (error) {
        fail(String(error))
      }
    })
  })
}
