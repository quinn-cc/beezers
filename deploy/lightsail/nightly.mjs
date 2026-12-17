// Standalone, dependency-free receiver. Imports no game code and never unpacks
// downloads. Only Caddy can reach this listener. The game runs as another user.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, chmod, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const MiB = 1024 * 1024
const buildId = /^[1-9]\d{0,9}\.[1-9]\d{0,5}$/
const names = ['Windows-x64.exe', 'macOS-arm64.pkg', 'Linux-x64.run', 'Linux-x64.deb', 'Server.zip']
const fileKinds = ['windows', 'mac', 'linux', 'linux', 'server']
const id = (manifest) => manifest.nightly + '.' + manifest.attempt
const ahead = (a, b) => a.nightly > b.nightly || (a.nightly === b.nightly && a.attempt > b.attempt)
export const signedBytes = (body) => Buffer.concat([Buffer.from('Beezers nightly v1\n'), body])
const text = (s) => typeof s === 'string' && s.length > 0 && s.length <= 128 && !/\p{Cc}/u.test(s)
const integer = (n) => Number.isSafeInteger(n) && n > 0

export function validate(manifest, now = Date.now()) {
  if (
    manifest?.channel !== 'nightly' ||
    !integer(manifest.nightly) ||
    !integer(manifest.attempt) ||
    !buildId.test(id(manifest)) ||
    !integer(manifest.protocol) ||
    !integer(manifest.run) ||
    !text(manifest.version) ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    !text(manifest.revision) ||
    !/^[a-f0-9]{40}$/.test(manifest.revision) ||
    !text(manifest.created) ||
    !(Math.abs(now - Date.parse(manifest.created)) < 30 * 60 * 1000) ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== names.length
  )
    return 0
  let sum = 0
  for (const [i, item] of manifest.files.entries()) {
    if (
      item?.name !== 'Beezers-Nightly-' + id(manifest) + '-' + names[i] ||
      item.kind !== fileKinds[i] ||
      !text(item.title) ||
      !text(item.os) ||
      !text(item.detail) ||
      !text(item.sha256) ||
      !/^[0-9a-f]{64}$/.test(item.sha256) ||
      !integer(item.bytes) ||
      item.bytes < MiB ||
      item.bytes > 360 * MiB
    )
      return 0
    sum += item.bytes
  }
  return sum <= 1024 * MiB ? sum : 0
}

// Each file occupies precisely its declared slice of the request, in manifest
// order. A broken connection, short file or digest error discards the lot.
async function writeFiles(input, dir, files) {
  let current
  let left = 0
  let index = 0
  let hash
  try {
    for await (let chunk of input) {
      while (chunk.length) {
        const file = files[index]
        if (!file) return false
        if (!current) {
          current = await open(join(dir, file.name), 'wx', 0o644)
          hash = createHash('sha256')
          left = file.bytes
        }
        const slice = chunk.subarray(0, left)
        await current.writeFile(slice)
        hash.update(slice)
        chunk = chunk.subarray(slice.length)
        left -= slice.length
        if (!left) {
          await current.close()
          current = undefined
          if (hash.digest('hex') !== file.sha256) return false
          index++
        }
      }
    }
    return index === files.length
  } finally {
    await current?.close()
  }
}

async function prune(root) {
  const folders = (await readdir(root)).filter((name) => buildId.test(name))
  folders.sort((a, b) => {
    const [x, y] = a.split('.').map(Number)
    const [u, v] = b.split('.').map(Number)
    return u - x || v - y
  })
  for (const old of folders.slice(3)) await rm(join(root, old), { recursive: true, force: true })
}

export async function receiver(root, key) {
  if (key.asymmetricKeyType !== 'ed25519' || key.type !== 'public') throw Error('Invalid publication key')
  const web = join(root, 'public')
  const latest = join(web, 'manifest.json')
  await mkdir(web, { recursive: true, mode: 0o755 })
  for (const entry of await readdir(root))
    if (/^stage-[a-zA-Z0-9]{6}$/.test(entry)) await rm(join(root, entry), { force: true, recursive: true })
  async function ingest(req, body) {
    let temp
    try {
      let manifest
      try {
        manifest = JSON.parse(body.toString('utf8'))
      } catch {
        return 400
      }
      const bytes = validate(manifest)
      if (!bytes || req.headers['content-length'] !== String(bytes) || req.headers['transfer-encoding'])
        return 400
      const previous = await readFile(latest, 'utf8').catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      if (previous && !ahead(manifest, JSON.parse(previous))) return 409
      temp = await mkdtemp(join(root, 'stage-'))
      const files = join(temp, 'files')
      await mkdir(files)
      if (!(await writeFiles(req, files, manifest.files))) return 422
      const sums = manifest.files.map((f) => f.sha256 + '  ' + f.name + '\n').join('')
      await writeFile(join(files, 'SHA256SUMS'), sums)
      const data = JSON.stringify(manifest, null, 2) + '\n'
      await writeFile(join(temp, 'manifest.json'), data)
      await chmod(files, 0o755)
      // A power loss between the two renames may leave an unreferenced folder.
      // It can only be replaced by a valid signature for this same build.
      const folder = join(web, id(manifest))
      await rm(folder, { force: true, recursive: true })
      await rename(files, folder)
      await rename(join(temp, 'manifest.json'), latest)
      console.log('Published Beezers Nightly', id(manifest), manifest.revision)
      await prune(web).catch(() => console.error('Old nightly cleanup failed'))
      return 201
    } catch (e) {
      console.error('Nightly transfer failed', e.code ?? 'storage error')
      return 500
    } finally {
      if (temp)
        await rm(temp, { recursive: true, force: true }).catch(() => console.error('Stage cleanup failed'))
    }
  }
  let busy = false
  const server = createServer(
    { maxHeaderSize: 12288, requestTimeout: 900000, headersTimeout: 10000 },
    async (req, res) => {
      const finish = (code) => {
        res.writeHead(code, { 'Content-Length': 0, 'Cache-Control': 'no-store', Connection: 'close' })
        res.end()
      }
      if (req.method !== 'PUT' || req.url !== '/api/nightly-publish') return finish(404)
      const meta = req.headers['x-beezers-manifest']
      const signature = req.headers['x-beezers-signature']
      if (
        !meta ||
        !signature ||
        !/^[a-zA-Z0-9_-]{1,8192}$/.test(meta) ||
        !/^[a-zA-Z0-9_-]{86}$/.test(signature)
      )
        return finish(403)
      const body = Buffer.from(meta, 'base64url')
      if (!verify(null, signedBytes(body), key, Buffer.from(signature, 'base64url'))) return finish(403)
      if (busy) return finish(409)
      busy = true
      const status = await ingest(req, body)
      busy = false
      finish(status)
    },
  )
  server.on('checkContinue', (_req, res) => res.writeHead(417, { Connection: 'close' }).end())
  return server
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const app = await receiver(
    '/var/lib/beezers-nightly',
    createPublicKey(await readFile('/etc/beezers-nightly/public.pem')),
  )
  app.listen(4174, '127.0.0.1')
}
