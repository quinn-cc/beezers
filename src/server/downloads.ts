import { createReadStream, existsSync, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

// A server may mount a directory of GitHub release assets. Never expose the
// containing build folder, arbitrary paths, symlinks or a private API token.
const artifact =
  /^(?:Beezers-(?:Windows-x64\.exe|macOS-(?:arm64|x64)\.pkg|Linux-x64\.(?:run|deb)|Server\.zip)|SHA256SUMS|manifest\.json)$/
export function releaseFiles(dir = process.env.BEEZERS_RELEASES_DIR || 'artifacts/releases') {
  const root = resolve(dir)
  const available = () => existsSync(resolve(root, 'manifest.json'))
  function serve(name: string, req: IncomingMessage, res: ServerResponse) {
    if (!artifact.test(name)) return false
    const path = resolve(root, name)
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file?.isFile()) {
      if (name === 'manifest.json')
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' })
          .end('{"files":[]}')
      else res.writeHead(404).end()
      return true
    }
    const json = name === 'manifest.json'
    res.setHeader('Content-Type', json ? 'application/json; charset=utf-8' : 'application/octet-stream')
    if (!json) res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'no-cache')
    let start = 0,
      end = file.size - 1
    const range = req.headers.range
    if (range) {
      const found = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!found || (!found[1] && !found[2])) start = -1
      else if (!found[1]) start = Number(found[2]) ? Math.max(0, file.size - Number(found[2])) : -1
      else {
        start = Number(found[1])
        if (found[2]) end = Math.min(end, Number(found[2]))
      }
      if (
        start < 0 ||
        start > end ||
        start >= file.size ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end)
      ) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + file.size }).end()
        return true
      }
      res.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`)
    }
    res.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1 })
    if (req.method === 'HEAD') res.end()
    else
      createReadStream(path, { start, end })
        .on('error', () => res.destroy())
        .pipe(res)
    return true
  }
  return { available, serve }
}
