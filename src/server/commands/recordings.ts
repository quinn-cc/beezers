import { CommandError, allowed, requireValue, wildcard } from '../../shared/commands.js'
import { HZ, BROADCAST_EVERY, type ServerPacket } from '../../shared/types.js'
import type { Room, Client } from '../rooms.js'
import type { ServerAPI } from './pack.js'

type Clip = { name: string; at: number; frames: Buffer[]; bytes: number; checkpoint: number }
type Review = { clip: Clip; index: number; status: 'load' | 'play' | 'loop' | 'pause'; dirty: boolean }
const hz = HZ / BROADCAST_EVERY,
  MB = 1024 * 1024
function nameOf(name = '') {
  requireValue(
    /^[\p{L}\d _.-]{1,56}$/u.test(name) && !name.startsWith('.'),
    'Choose a clip name of 1–56 characters, without a path.',
  )
  return name
}
const seconds = (n: number) => Math.round((100 * n) / hz) / 100
// Only public frame data enters the buffer. Each frame is self-contained,
// so a seek never reconstructs private chat, settings or moderation events.
export class Tapes {
  private buffer: Buffer[] = []
  private bytes = 0
  private size = 8
  private interval = 1
  private recording = false
  private filename = ''
  private clips = new Map<string, Clip>()
  private reads = new Map<Client, Review>()
  constructor(private readonly room: Room) {}
  names() {
    return [...this.clips.keys()]
  }
  private trim() {
    while (this.bytes > this.size * MB || this.buffer.length > hz * 60 * 30)
      this.bytes -= this.buffer.shift()!.length
  }
  capture(packet: Buffer) {
    if (!this.recording) return
    this.buffer.push(packet)
    this.bytes += packet.length
    this.trim()
  }
  private save(raw: string, tail?: string) {
    const name = nameOf(raw)
    requireValue(this.buffer.length, 'Record a few frames first.')
    const time = tail === undefined ? seconds(this.buffer.length) : Number(tail)
    requireValue(Number.isFinite(time) && time > 0, 'Specify seconds of recent action to save.')
    const frames = this.buffer.slice(-Math.ceil(time * hz))
    const bytes = frames.reduce((n, f) => n + f.length, 0)
    const protectedClips = new Set([...this.reads.values()].map((v) => v.clip))
    requireValue(!protectedClips.has(this.clips.get(name)!), 'That clip is being viewed.')
    const clips = new Map(this.clips)
    clips.delete(name)
    let total = [...clips.values()].reduce((sum, t) => sum + t.bytes, bytes)
    for (const [k, t] of clips) {
      if (total <= 24 * MB && clips.size < 12) break
      if (protectedClips.has(t)) continue
      clips.delete(k)
      total -= t.bytes
    }
    requireValue(total <= 24 * MB && clips.size < 12, 'All available recording space is in use.')
    clips.set(name, { name, at: Date.now(), frames, bytes, checkpoint: Math.round(this.interval * hz) })
    this.clips = clips
    const { control } = this.room
    const replay = control.describe().find((d) => d.handler === 'tape' && d.option === 'replay')
    if (replay)
      for (const peer of this.room.clients) {
        if (allowed(control.rank(peer), replay.level)) control.refreshMenu(peer)
      }
    return 'Saved ' + name + ' · ' + seconds(frames.length) + ' s in this room.'
  }
  private list(args: string[]) {
    const [arg, ...filter] = args
    const pattern = (['-t', '-n', '--'].includes(arg) ? filter : args).join(' ')
    const rows = [...this.clips.values()]
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => wildcard(c.name, '*' + pattern + '*'))
    if (arg === '-n') rows.sort((a, b) => a.c.name.localeCompare(b.c.name))
    if (arg === '-t') rows.sort((a, b) => b.c.at - a.c.at)
    return rows.length
      ? rows.map(
          ({ c, i }) =>
            '#' +
            (i + 1) +
            ' ' +
            c.name +
            ' · ' +
            seconds(c.frames.length) +
            ' s · ' +
            Math.ceil(c.bytes / 1024) +
            ' KiB',
        )
      : 'No matching recordings in this room.'
  }
  private record(op: string, args: string[]) {
    const [value, tail] = args
    if (op === 'start' || op === 'file') {
      requireValue(!this.recording, 'Recording already active.')
      this.filename = op === 'file' ? nameOf(value) : ''
      this.buffer = []
      this.bytes = 0
      this.recording = true
      return 'Recording started' + (this.filename ? ' · ' + this.filename : '') + '.'
    }
    if (op === 'stop') {
      requireValue(this.recording, 'No recording is running.')
      this.recording = false
      return this.filename ? this.save(this.filename) : 'Recording stopped. The buffer is ready to save.'
    }
    if (op === 'save') return this.save(value, tail)
    if (op === 'size') {
      if (value) {
        const n = Number(value)
        requireValue(Number.isInteger(n) && n >= 1 && n <= 16, 'Choose a buffer of 1–16 MiB.')
        this.size = n
        this.trim()
      }
      return 'Replay buffer · ' + this.size + ' MiB'
    }
    if (op === 'rate') {
      if (value) {
        const n = Number(value)
        requireValue(
          Number.isFinite(n) && n >= 1 / hz && n <= 30,
          'Choose a checkpoint interval of 0.05–30 seconds.',
        )
        this.interval = n
      }
      return 'Replay checkpoints · ' + this.interval + ' s'
    }
    requireValue(!op || op === 'stats', 'Unknown recording action.')
    return (
      (this.recording ? 'Recording' : 'Buffer stopped') +
      ' · ' +
      seconds(this.buffer.length) +
      ' s · ' +
      (this.bytes / MB).toFixed(2) +
      ' / ' +
      this.size +
      ' MiB · ' +
      this.clips.size +
      ' clips'
    )
  }
  private signal(c: Client, r: Review, stop = false) {
    const packet: Extract<ServerPacket, { op: 'review' }> = {
      op: 'review',
      status: stop ? 'stop' : r.status,
      name: r.clip.name,
      position: seconds(r.index),
      duration: seconds(r.clip.frames.length),
    }
    c.send(packet)
  }
  reviewing(c: Client) {
    return this.reads.has(c)
  }
  leave(c: Client) {
    this.reads.delete(c)
  }
  output(c: Client, live: Buffer) {
    const r = this.reads.get(c)
    if (!r) return live
    const running = r.status === 'play' || r.status === 'loop'
    if (!running && !r.dirty) return
    r.dirty = false
    const output = r.clip.frames[r.index]
    if (running) {
      if (r.index >= r.clip.frames.length - 1) {
        if (r.status === 'loop') r.index = 0
        else r.status = 'pause'
        this.signal(c, r)
      } else r.index++
    }
    return output
  }
  private replay(c: Client, op: string, args: string[]) {
    if (op === 'load') {
      const key = args.join(' ')
      const clip = /^#\d+$/.test(key)
        ? [...this.clips.values()][Number(key.slice(1)) - 1]
        : this.clips.get(key)
      requireValue(clip, 'No such recording. List the room recordings first.')
      const read: Review = { clip, index: 0, status: 'load', dirty: true }
      this.reads.set(c, read)
      this.room.match.releaseControls(c.id)
      this.signal(c, read)
      return 'Loaded ' + clip.name + ' · your live tank remains in the arena.'
    }
    const r = this.reads.get(c)
    requireValue(r, 'Load a recording first.')
    switch (op) {
      case 'play':
      case 'loop':
        if (r.index === r.clip.frames.length - 1) r.index = 0
        r.status = op
        break
      case 'pause':
        r.status = 'pause'
        break
      case 'stop':
        this.leave(c)
        this.signal(c, r, true)
        return 'Resumed live play.'
      case 'skip': {
        const shift = Number(args[0])
        requireValue(Number.isFinite(shift), 'Specify a number of seconds to skip.')
        const unit = r.clip.checkpoint
        const target = r.index + Math.round(shift * hz)
        r.index = Math.min(r.clip.frames.length - 1, Math.max(0, Math.round(target / unit) * unit))
        r.dirty = true
        break
      }
      case 'stats':
      case '':
        break
      default:
        throw new CommandError('Unknown replay action.')
    }
    this.signal(c, r)
    return (
      r.clip.name + ' · ' + r.status + ' · ' + seconds(r.index) + ' / ' + seconds(r.clip.frames.length) + ' s'
    )
  }
  command(c: Client, args: string[], record: boolean) {
    const op = (args[0] ?? '').toLowerCase(),
      options = args.slice(1)
    if (op === 'list') return this.list(options)
    return record ? this.record(op, options) : this.replay(c, op, options)
  }
}
export function recordings(api: ServerAPI) {
  api.provide('tape', ({ context: { peer, control }, args, definition }) =>
    control.tapes.command(peer, args, definition.option === 'record'),
  )
}
