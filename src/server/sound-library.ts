import type { IncomingMessage, ServerResponse } from 'node:http'
import { constants, lstatSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { isAbsolute, join } from 'node:path'
import { cueIds, samples, type Cue } from '../shared/samples.js'

const paths = [
  '/snap/bzflag/current/usr/share/games/bzflag',
  '/usr/share/games/bzflag',
  '/usr/share/bzflag',
  '/usr/local/share/bzflag',
  '/usr/local/share/games/bzflag',
  '/opt/homebrew/share/bzflag',
  '/Applications/BZFlag.app/Contents/Resources/data',
  '/Applications/BZFlag.app/Contents/Resources',
]
function isLocal(a?: string) {
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}
function allowed(req: IncomingMessage, bind: string) {
  const h = req.headers
  const request = h['x-beezers'] ?? h['x-skytreads']
  if (!isLocal(bind) || !isLocal(req.socket.remoteAddress) || request !== 'audio') return false
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(h.host ?? '')) return false
  if (h.origin && h.origin !== 'http://' + h.host && h.origin !== 'https://' + h.host) return false
  if (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') return false
  return !Object.keys(h).some(
    (name) => name === 'forwarded' || name.startsWith('x-forwarded-') || name === 'x-real-ip',
  )
}
interface LocalSample {
  name: string
  dev: number
  ino: number
  size: number
}
const maxSample = 4 * 1024 * 1024
function discover(directory?: string) {
  const found = new Map<string, LocalSample>()
  if (directory && !isAbsolute(directory)) return found
  for (const folder of directory ? [directory] : paths) {
    for (const cue of cueIds) {
      const name = join(folder, samples[cue] + '.wav')
      try {
        const s = lstatSync(name, { throwIfNoEntry: false })
        if (s?.isFile() && s.size > 44 && s.size <= maxSample)
          found.set(cue, { name, dev: s.dev, ino: s.ino, size: s.size })
      } catch {
        /* Optional, unreadable installation. */
      }
    }
    if (found.size) break
  }
  return found
}

// A package update or a folder edit can happen between discovery and a
// request. Check the open descriptor and use that same file for playback.
async function checked(file: LocalSample) {
  const handle = await open(
    file.name,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  let valid = false
  try {
    const stats = await handle.stat()
    if (!stats.isFile() || stats.dev !== file.dev || stats.ino !== file.ino || stats.size !== file.size)
      return
    const header = Buffer.alloc(12)
    await handle.read(header, 0, header.length, 0)
    if (header.toString('latin1', 0, 4) !== 'RIFF' || header.toString('latin1', 8, 12) !== 'WAVE') return
    valid = true
    return handle
  } finally {
    if (!valid) await handle.close()
  }
}

// Native playback only accepts the same local allowlist. A remote match
// cannot supply filenames, upload samples or request audio from this device.
export async function readInstalledSounds(
  visit: (key: Cue, wav: Buffer) => void,
  directory = process.env.BEEZERS_SOUND_DIR ?? process.env.SKYTREADS_SOUND_DIR,
) {
  const files = discover(directory)
  for (const key of cueIds) {
    const file = files.get(key)
    if (!file) continue
    const handle = await checked(file).catch(() => undefined)
    if (!handle) continue
    try {
      const wav = Buffer.alloc(file.size)
      const { bytesRead } = await handle.read(wav, 0, wav.length, 0)
      if (bytesRead === wav.length) visit(key, wav)
    } finally {
      await handle.close()
    }
  }
}
async function sendClip(file: LocalSample, res: ServerResponse, head: boolean) {
  const handle = await checked(file)
  if (!handle) {
    res.writeHead(404).end()
    return
  }
  try {
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': file.size })
    if (head) res.end()
    else await pipeline(handle.createReadStream({ autoClose: false, start: 0, end: file.size - 1 }), res)
  } finally {
    await handle.close()
  }
}

// Only a loopback game on this same device may play local files. Never
// accept filenames or directories from the browser or publish host paths.
export function soundLibrary(directory = process.env.BEEZERS_SOUND_DIR ?? process.env.SKYTREADS_SOUND_DIR) {
  let library: Map<string, LocalSample> | undefined
  return (req: IncomingMessage, res: ServerResponse, path: string, bind: string) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (!allowed(req, bind)) {
      res.writeHead(404).end()
      return
    }
    if (path === '/api/sounds') {
      // A manual rescan should see installs made while this host was running.
      library = discover(directory)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([...library.keys()]))
      return
    }
    library ??= discover(directory)
    const file = library.get(path.slice('/api/sounds/'.length))
    if (!file) {
      res.writeHead(404).end()
      return
    }
    void sendClip(file, res, req.method === 'HEAD').catch(() => {
      if (!res.headersSent && !res.destroyed) res.writeHead(404).end()
      else res.destroy()
    })
  }
}
