import { createHash, createPrivateKey, sign, verify, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { PROTOCOL, type RoomInfo } from '../shared/types.js'
import { playableSides } from '../shared/teams.js'
import { communityOrigin } from '../shared/lan.js'
import type { Catalog } from '../shared/content.js'
import { previewRoom, type Rooms } from './rooms.js'
import type { Partner } from './lobby.js'
import { codePattern } from './protocol.js'

// The directory never visits other servers, accepts a world upload, or
// copies player identities. The operator approves the complete room spec.
// A host's only authority is to renew its own short-lived presence.
const presence = z.strictObject({
  protocol: z.literal(PROTOCOL),
  time: z.int().positive(),
  origin: z.string().max(220),
  code: z.string().regex(codePattern),
  spec: z.string().regex(/^[a-f0-9]{64}$/),
  idle: z.boolean(),
  membersOnly: z.boolean(),
  humans: z.int().min(0).max(128),
  bots: z.literal(0),
  sideCounts: z
    .array(z.strictObject({ humans: z.int().min(0).max(128), bots: z.literal(0) }))
    .max(7)
    .optional(),
  viewers: z.int().min(0).max(2048),
  stage: z.enum(['ready', 'play', 'over']),
  remaining: z.int().min(0).max(86400),
})
const envelope = z.strictObject({ record: presence, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) })
const ttl = 90_000
const maxBytes = 1536
export const directoryPath = '/api/directory/presence'
function encoded(record: z.infer<typeof presence>) {
  return Buffer.from('Beezers directory v1\n' + JSON.stringify(record))
}
function spec(room: RoomInfo) {
  return createHash('sha256')
    .update(JSON.stringify([room.revision, room.rules, room.world.gravity, room.mods.map((m) => m.sha256)]))
    .digest('hex')
}
export function announcement(room: RoomInfo, origin: string, key: KeyObject, time = Date.now()) {
  if (room.private || room.remote || !communityOrigin(origin))
    throw Error('Only a directly hosted public room can be announced.')
  const { code, idle, membersOnly, humans, bots, viewers, stage, remaining } = room
  const record = presence.parse({
    time,
    origin,
    code,
    protocol: PROTOCOL,
    spec: spec(room),
    idle: !!idle,
    membersOnly: !!membersOnly,
    humans,
    bots,
    sideCounts: room.sideCounts,
    viewers,
    stage,
    remaining: Math.max(0, Math.ceil(remaining)),
  })
  return JSON.stringify({ record, signature: sign(null, encoded(record), key).toString('base64url') })
}
export class Directory {
  private entries = new Map<string, { key: KeyObject; room: RoomInfo; time: number; digest: string }>()
  private since = 0
  private requests = 0
  constructor(base: Catalog, partners: Map<string, Partner>) {
    for (const [id, { origin, key, slot }] of partners) {
      const room: RoomInfo = { ...previewRoom(base, slot), remote: origin }
      this.entries.set(id, { key, room, time: 0, digest: spec(room) })
    }
  }
  list(now = Date.now()) {
    return Array.from(this.entries.values())
      .filter((entry) => entry.time > 0 && now < entry.time + ttl)
      .map((entry) => entry.room)
  }
  accept(text: string, now = Date.now()) {
    if (Buffer.byteLength(text) > maxBytes) return false
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return false
    }
    const parsed = envelope.safeParse(body)
    if (!parsed.success) return false
    const { record, signature } = parsed.data
    const entry = this.entries.get(record.origin + '/' + record.code)
    const { time, idle, membersOnly, humans, bots, viewers, stage, remaining } = record
    if (
      !entry ||
      entry.time >= time ||
      Math.abs(now - time) > 35_000 ||
      entry.digest !== record.spec ||
      humans > entry.room.rules.capacity ||
      (record.sideCounts &&
        (record.sideCounts.length !== playableSides(entry.room.rules).length ||
          record.sideCounts.reduce((total, side) => total + side.humans, 0) !== humans)) ||
      (idle && (humans + viewers > 0 || stage !== 'ready')) ||
      !verify(null, encoded(record), entry.key, Buffer.from(signature, 'base64url'))
    )
      return false
    entry.time = time
    entry.room = {
      ...entry.room,
      sideCounts: record.sideCounts,
      idle,
      membersOnly,
      humans,
      bots,
      viewers,
      stage,
      remaining,
    }
    return true
  }
  async handle(req: IncomingMessage, res: ServerResponse) {
    const reply = (status: number) => {
      res.writeHead(status, { 'Cache-Control': 'no-store' }).end()
    }
    if (!this.entries.size) return reply(404)
    if (req.method !== 'POST') return reply(405)
    if (req.headers.origin || req.headers['content-type'] !== 'application/json') return reply(403)
    const n = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(n) || n < 1 || n > maxBytes) return reply(413)
    const now = Date.now()
    if (now - this.since >= 1000) {
      this.since = now
      this.requests = 0
    }
    if (++this.requests > 64) return reply(429)
    const chunks: Buffer[] = []
    try {
      for await (const chunk of req) chunks.push(chunk)
      reply(this.accept(Buffer.concat(chunks).toString('utf8')) ? 204 : 403)
    } catch {
      if (!res.headersSent) reply(400)
    }
  }
}

// This runs only on a community host that explicitly configures a destination.
export function publisher(rooms: Rooms, env: NodeJS.ProcessEnv = process.env, send = fetch) {
  const directory = env.BEEZERS_ANNOUNCE_TO
  if (!directory) return
  const origin = env.BEEZERS_PUBLIC_ORIGIN
  const file = env.BEEZERS_LISTING_KEY
  if (!origin || !file || !communityOrigin(origin) || !communityOrigin(directory) || origin === directory)
    throw Error('Listing needs a public origin, a separate HTTPS directory, and a listing key file.')
  const key = createPrivateKey(readFileSync(file))
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Use a dedicated Ed25519 listing key.')
  const selected = env.BEEZERS_ANNOUNCE_CODES?.split(',').map((v) => v.trim()) ?? []
  if (!selected.length || selected.some((code) => !rooms.list().some((r) => r.code === code)))
    throw Error('Set BEEZERS_ANNOUNCE_CODES to the public room codes approved for this host.')
  const active = new AbortController()
  let pending = false,
    failed = false
  const publish = async () => {
    if (pending || active.signal.aborted) return
    pending = true
    try {
      for (const room of rooms.list().filter((room) => selected.includes(room.code))) {
        const res = await send(directory + directoryPath, {
          method: 'POST',
          body: announcement(room, origin, key),
          signal: AbortSignal.any([active.signal, AbortSignal.timeout(5000)]),
          headers: { 'Content-Type': 'application/json' },
          redirect: 'error',
          credentials: 'omit',
        })
        await res.body?.cancel()
        if (res.status !== 204) throw Error('Rejected listing')
      }
      failed = false
    } catch {
      if (!failed && !active.signal.aborted)
        console.warn('Community listing unavailable. Check the approved room, host, key and game version.')
      failed = true
    } finally {
      pending = false
    }
  }
  void publish()
  const timer = setInterval(() => void publish(), 30000)
  timer.unref()
  return () => {
    clearInterval(timer)
    active.abort()
  }
}
