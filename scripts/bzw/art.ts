import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { fail, type Node } from './format.js'

export const sha = (content: Buffer | string) => createHash('sha256').update(content).digest('hex')

// Walk only regular files under the supplied directory. Neither a map nor
// a sidecar ever provides a path to readFileSync directly.
export function files(root: string, pattern: RegExp) {
  if (!lstatSync(root).isDirectory()) throw Error('Expected a directory: ' + root)
  const matches: string[] = []
  function walk(prefix: string) {
    for (const dirent of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const file = prefix + dirent.name
      if (dirent.isDirectory()) walk(file + '/')
      else if (dirent.isFile() && pattern.test(file)) matches.push(file)
    }
  }
  walk('')
  return matches.sort()
}

export function read(path: string, limit: number) {
  const info = lstatSync(path)
  if (!info.isFile() || info.size > limit) throw Error('Invalid or oversized file ' + path)
  return readFileSync(path)
}

// Record the encoded raster unchanged. Check the header and size before
// adding a texture to a build, including indexed PNGs and lossless WebP.
function dimensions(b: Buffer) {
  if (b.length < 24) return
  if (
    b.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
    b.subarray(-12).toString('hex') === '0000000049454e44ae426082'
  )
    return { ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b.readUInt16BE(0) === 0xffd8 && b.readUInt16BE(b.length - 2) === 0xffd9) {
    let cursor = 2
    while (cursor + 9 < b.length && b[cursor] === 0xff) {
      const type = b[cursor + 1]
      if (type === 0xff) {
        cursor++
        continue
      }
      const length = b.readUInt16BE(cursor + 2)
      if (length < 2 || cursor + length + 2 > b.length || type === 0xda) break
      if ([0xc0, 0xc1, 0xc2].includes(type) && length >= 8)
        return { ext: 'jpg', width: b.readUInt16BE(cursor + 7), height: b.readUInt16BE(cursor + 5) }
      cursor += 2 + length
    }
  }
  if (
    b.length >= 30 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.readUInt32LE(4) === b.length - 8 &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const tag = b.toString('ascii', 12, 16)
    if (tag === 'VP8X' && !(b[20] & 2))
      return { ext: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
    if (tag === 'VP8L' && b[20] === 47)
      return {
        ext: 'webp',
        width: (b.readUInt16LE(21) & 16383) + 1,
        height: ((b.readUInt32LE(21) >>> 14) & 16383) + 1,
      }
    if (tag === 'VP8 ')
      return { ext: 'webp', width: b.readUInt16LE(26) & 16383, height: b.readUInt16LE(28) & 16383 }
  }
}

export type Asset = { file: string; sha256: string; width: number; height: number; output: string }
const key = (s: string) => s.normalize('NFC').toLowerCase()
const stem = (s: string) => s.slice(0, s.length - extname(s).length)

export class TextureLibrary {
  private paths = new Map<string, Set<string>>()
  private loaded = new Map<string, Asset>()
  readonly assets = new Map<string, Buffer>()
  constructor(private root?: string) {
    if (!root) return
    for (const file of files(root, /\.(?:png|jpe?g|webp)$/i)) {
      for (const path of [file, basename(file)])
        for (const name of [path, stem(path)]) {
          const id = key(name)
          let options = this.paths.get(id)
          if (!options) this.paths.set(id, (options = new Set()))
          options.add(file)
        }
    }
  }
  resolve(n: Node, reference: string, optional = false) {
    let name = reference
    if (/^https?:\/\//i.test(name)) {
      const url = new URL(name)
      if (url.username || url.password) fail(n, 'texture URL cannot contain credentials')
      name = decodeURIComponent(url.pathname.slice(1))
    }
    if (!name || name.startsWith('/') || /[:\\\x00-\x1f]/.test(name) || name.split('/').includes('..'))
      fail(n, 'invalid texture reference')
    name = name.replace(/^\.\//, '')
    const hit = this.paths.get(key(name)) ?? this.paths.get(key(basename(name)))
    if (!hit) {
      if (optional) return
      fail(
        n,
        'missing local texture ' + name + '. Supply the file under --textures or use a sidecar mapping.',
      )
    }
    if (hit.size !== 1) fail(n, 'ambiguous texture ' + name + ', give its relative path')
    const [file] = hit
    let asset = this.loaded.get(file)
    if (!asset) {
      const data = read(join(this.root!, file), 16 * 1024 * 1024)
      const info = dimensions(data)
      if (!info || !info.width || !info.height || Math.max(info.width, info.height) > 4096)
        fail(n, 'expected a PNG, JPEG or still WebP up to 4096 × 4096: ' + file)
      const sha256 = sha(data),
        output = sha256 + '.' + info.ext
      asset = { file, sha256, width: info.width, height: info.height, output }
      this.loaded.set(file, asset)
      this.assets.set(output, data)
    }
    return asset
  }
}
