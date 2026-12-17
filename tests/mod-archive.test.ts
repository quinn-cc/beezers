import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { strToU8, zipSync, type ZipOptions } from 'fflate'
import { readModArchive } from '../src/server/community/archive.js'
import { Problem } from '../src/server/community/db.js'

const limit = 2 * 1024 * 1024
const bytes = strToU8('{"mod":"example"}')
const single = (data: Uint8Array = bytes, options: ZipOptions = {}, name = 'mod.json') =>
  Buffer.from(zipSync({ [name]: [data, options] }))
const directory = (data: Buffer) => data.readUInt32LE(data.length - 6)
const reject = (data: Uint8Array, label?: string) => assert.throws(() => readModArchive(data), Problem, label)

test('reads stored and deflated mod files from byte slices and ignores empty directory records', () => {
  const script = strToU8('export const value = 1')
  const png = Uint8Array.of(137, 80, 78, 71)
  const zip = zipSync({
    'mod.json': [bytes, { level: 0 }],
    'readme.md': strToU8('Read me'),
    scripts: { 'game.js': [script, { level: 9, os: 3, attrs: 0x81a40000 }] },
    art: { 'tank.png': png },
    'license.txt': new Uint8Array(),
  })
  const frame = Buffer.concat([Buffer.of(1, 2), zip, Buffer.of(3, 4)])
  const files = readModArchive(frame.subarray(2, -2))
  assert.deepEqual(
    [...files.keys()],
    ['mod.json', 'readme.md', 'scripts/game.js', 'art/tank.png', 'license.txt'],
  )
  frame.fill(0)
  assert.deepEqual(files.get('mod.json'), bytes)
  assert.deepEqual(files.get('scripts/game.js'), script)
  assert.deepEqual(files.get('art/tank.png'), png)
  assert.equal(files.get('license.txt')!.length, 0)
})

test('accepts ordinary Unix ZIP fields, ASCII with the UTF-8 flag, and both streaming descriptors', () => {
  const base = single(bytes, {
    os: 3,
    attrs: 0x81a40000,
    extra: { 0x5455: Uint8Array.of(1, 1, 2, 3, 4), 0x7875: Uint8Array.of(1, 1, 4, 1, 4) },
  })
  assert.deepEqual(readModArchive(base).get('mod.json'), bytes)
  for (const signed of [false, true]) {
    const at = directory(base)
    const descriptor = Buffer.alloc(signed ? 16 : 12)
    if (signed) descriptor.writeUInt32LE(0x08074b50, 0)
    base.copy(descriptor, descriptor.length - 12, 14, 26)
    const zip = Buffer.concat([base.subarray(0, at), descriptor, base.subarray(at)])
    zip.writeUInt32LE(at + descriptor.length, zip.length - 6)
    zip.writeUInt16LE(0x808, 6)
    zip.writeUInt16LE(0x808, directory(zip) + 8)
    zip.fill(0, 14, 26)
    assert.deepEqual(readModArchive(zip).get('mod.json'), bytes)
    zip[directory(zip) - 1] ^= 1
    reject(zip)
  }
})

test('rejects ambiguous names, hidden metadata, file and directory collisions, and device paths', () => {
  for (const path of [
    '/mod.json',
    '../mod.json',
    'art/../tank.png',
    './mod.json',
    'art/./tank.png',
    'art//tank.png',
    'c:/evil.js',
    'a\\b.json',
    'mod.json\0.js',
    'bad name.js',
    'möd.json',
    'MOD.json',
    'extra.Js',
    '.hidden.js',
    '.git/config.txt',
    '__macosx/notes.txt',
    'aux.txt',
    'nul/a.png',
    'com1.js',
    'lpt9/a.txt',
    'notes..txt',
    'game.wasm',
    'notes.zip',
    'payload',
    'bad/',
    'x'.repeat(240) + '.txt',
  ])
    reject(single(bytes, {}, path), path)
  reject(zipSync({ 'a.js': bytes, 'a.js/b.json': bytes }))
  reject(zipSync({ 'a.js/b.json': bytes, 'a.js': bytes }))
  reject(zipSync({ 'a.js': bytes, 'a.js/': new Uint8Array() }))
  const duplicate = Buffer.from(zipSync({ 'a.js': bytes, 'b.js': bytes }))
  const pos = duplicate.indexOf('b.js')
  duplicate[pos] = duplicate[duplicate.lastIndexOf('b.js')] = 97
  reject(duplicate)
})

test('rejects symlinks, device records, encryption, ZIP64, overrides and unrecognized metadata', () => {
  for (const os of [0, 3])
    for (const attrs of [
      0xa1ff0000, 0x21ff0000, 0x61ff0000, 0x11ff0000, 0xc1ff0000, 0x41ff0000, 0x400, 8, 16,
    ])
      reject(single(bytes, { os, attrs }))
  for (const field of [0x000d, 0x7075, 0x9901, 0x5455, 0x7875, 0x4321])
    reject(single(bytes, { extra: { [field]: Uint8Array.of(1) } }))
  const zip64Extra = single(bytes, { extra: { 0x4321: new Uint8Array(16) } })
  zip64Extra.writeUInt16LE(1, 30 + 'mod.json'.length)
  zip64Extra.writeUInt16LE(1, directory(zip64Extra) + 46 + 'mod.json'.length)
  reject(zip64Extra)
  reject(single(bytes, { comment: 'extra data' }))
  for (const flags of [1, 0x10, 0x20, 0x40, 0x100, 0x1000, 0x2000, 0x8000]) {
    const zip = single()
    zip.writeUInt16LE(flags, 6)
    zip.writeUInt16LE(flags, directory(zip) + 8)
    reject(zip)
  }
  const method = single()
  method.writeUInt16LE(12, 8)
  method.writeUInt16LE(12, directory(method) + 10)
  reject(method)
  const zip64 = single()
  zip64.writeUInt16LE(45, 4)
  zip64.writeUInt16LE(45, directory(zip64) + 6)
  reject(zip64)
})

test('enforces both byte budgets, directory bounds and actual file count before expansion', () => {
  const count = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i + '.txt', bytes]))
  const dir = { 'assets/': new Uint8Array() }
  assert.equal(readModArchive(zipSync({ ...dir, ...count(48) })).size, 48)
  reject(zipSync(count(49)))
  reject(zipSync({}))
  reject(zipSync(dir))
  const dirs = Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['d' + i + '/', new Uint8Array()]))
  reject(zipSync({ ...dirs, 'mod.json': bytes }))
  const overhead = single(new Uint8Array(), { level: 0 }).length
  const exact = single(new Uint8Array(limit - overhead), { level: 0 })
  assert.equal(exact.length, limit)
  assert.equal(readModArchive(exact).get('mod.json')!.length, limit - overhead)
  reject(single(new Uint8Array(limit - overhead + 1), { level: 0 }))
  assert.equal(readModArchive(single(new Uint8Array(limit))).get('mod.json')!.length, limit)
  reject(zipSync({ 'a.txt': new Uint8Array(limit / 2), 'b.txt': new Uint8Array(limit / 2 + 1) }))
  const oversized = single(new Uint8Array(limit + 1))
  reject(oversized)
  oversized.writeUInt32LE(32, 22)
  oversized.writeUInt32LE(32, directory(oversized) + 24)
  reject(oversized, 'inflated stream is larger than both advertised lengths')
})

test('requires exact compressed streams, output sizes and checksums, and rejects nested archives', () => {
  for (const level of [0, 6] as const) {
    const corrupt = single(bytes, { level })
    corrupt.writeUInt32LE(0, 14)
    corrupt.writeUInt32LE(0, directory(corrupt) + 16)
    reject(corrupt, 'CRC')
  }
  const longer = single()
  longer.writeUInt32LE(bytes.length + 1, 22)
  longer.writeUInt32LE(bytes.length + 1, directory(longer) + 24)
  reject(longer)
  const zip = single()
  const end = directory(zip)
  const hidden = Buffer.concat([zip.subarray(0, end), Buffer.from('junk'), zip.subarray(end)])
  hidden.writeUInt32LE(end + 4, hidden.length - 6)
  hidden.writeUInt32LE(zip.readUInt32LE(18) + 4, 18)
  hidden.writeUInt32LE(hidden.readUInt32LE(18), directory(hidden) + 20)
  reject(hidden, 'unconsumed deflate bytes')
  reject(single(zip, {}, 'data.js'))
  reject(single(Buffer.concat([Buffer.from('prefix'), zip]), {}, 'data.png'))
  reject(single(gzipSync(bytes), {}, 'data.png'))
})

test('malformed or overlapping local records and broken end records fail with a safe problem', () => {
  const valid = single()
  for (let i = 0; i < valid.length; i++) reject(valid.subarray(0, i))
  reject(Buffer.concat([valid, Buffer.of(0)]))
  reject(Buffer.concat([Buffer.of(0), valid]))
  const at = directory(valid)
  const end = valid.length - 22
  for (const field of [
    0,
    4,
    6,
    8,
    14,
    18,
    22,
    26,
    28,
    30,
    at,
    at + 8,
    at + 16,
    at + 20,
    at + 24,
    at + 28,
    at + 30,
    at + 32,
    at + 34,
    at + 42,
    at + 46,
    end,
    end + 4,
    end + 6,
    end + 8,
    end + 10,
    end + 12,
    end + 16,
    end + 20,
  ]) {
    const bad = Buffer.from(valid)
    bad[field] ^= 0x80
    reject(bad, 'corrupt field ' + field)
  }
  const overlap = Buffer.from(zipSync({ 'a.txt': bytes, 'b.txt': bytes }))
  overlap.writeUInt32LE(1, directory(overlap) + 46 + 5 + 42)
  reject(overlap)
})
