import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { modFiles, zipMod } from '../scripts/mod-files.js'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'
import { Problem } from '../src/server/community/db.js'
import { normalizePng } from '../src/server/community/mod-image.js'
import { normalizeWave } from '../src/server/community/mod-audio.js'
import { modWave } from '../src/shared/mod-audio.js'
import { compileSubmission } from '../src/server/community/mod-package.js'
import { Match } from '../src/server/match.js'
import {
  applyMods,
  digestMod,
  MAX_SCRIPT_BYTES,
  MAX_SUBMISSION_BYTES,
  verifyMod,
} from '../src/shared/mods.js'
import { catalog, equip, game, place, step } from './fixture.js'

const creator = 'Example author'
const header = { api: 1, id: 'test-pack', name: 'Test', description: 'A sample pack', version: '1.0.0' }
const demo = { ...header, tuning: { speed: catalog.physics.speed } }
const json = (input: unknown) => strToU8(JSON.stringify(input))
const submit = (bytes: Uint8Array, zip = false) => compileSubmission(bytes, zip, creator, catalog)
const archive = (manifest: unknown, files: Record<string, Uint8Array> = {}) =>
  submit(zipSync({ 'manifest.json': json(manifest), ...files }), true)

test('Afterglow ZIP compiles to the same verifiable package as an inline submission', () => {
  const files = modFiles('examples/afterglow')
  const { pack, info, payload } = submit(zipMod(files), true)
  const bytes = Buffer.from(payload)
  assert.equal(info.id, 'afterglow')
  assert.equal(info.author, creator)
  assert.equal(info.cover, true)
  assert.equal(info.screenshots, 1)
  assert.equal(info.sounds, 1)
  assert.equal(info.notes, true)
  assert.equal(info.scripted, true)
  assert.equal(info.bytes, bytes.length)
  assert.equal(info.sha256, digestMod(bytes))
  assert.equal(pack.script, files['scripts/main.js'].toString())
  assert.equal(pack.readme, files['readme.md'].toString())
  assert.equal(pack.cover, normalizePng(files['art/cover.png'], true).toString('base64'))
  assert.equal(pack.screenshots?.[0], normalizePng(files['art/gameplay.png'], true).toString('base64'))
  assert.equal(submit(bytes).info.sha256, info.sha256)
  const installed = applyMods(catalog, [verifyMod(info, bytes).pack])
  assert.equal(installed.flags['aurora-prism'].code, 'AP')
  assert.equal(installed.sounds?.['aurora-prism']?.pickup, files['sounds/prism.wav'].toString('base64'))
  assert.equal(catalog.sounds?.['aurora-prism'], undefined)
  assert.equal(
    installed.art?.['aurora-prism'],
    normalizePng(files['art/prism.png'], false).toString('base64'),
  )
  assert.equal(installed.extensions?.find((m) => m.id === pack.id)?.script, pack.script)
  assert.ok(!catalog.flags['aurora-prism'] && !catalog.art?.['aurora-prism'])

  const room = new Match(
    { ...installed, maps: { windward: game().g.map } },
    {
      ...installed.defaults,
      teams: ['kites', 'rays'],
      fill: 0,
      modSettings: { afterglow: { duration: 4 } },
    },
  )
  const pilot = room.add('pilot', 'Flyer', 'kites', 'comet')
  place(pilot, 0, 0)
  step(room, 1, pilot, { jump: true })
  assert.equal(room.frame.echoes.length, 0)
  place(pilot, 0, 0)
  equip(room, pilot, 'aurora-prism')
  step(room, 1, pilot, { jump: true })
  assert.equal(room.frame.echoes[0]?.owner, pilot.id)
  assert.ok(room.frame.echoes[0].life > 3.9 && room.frame.echoes[0].life <= 4)
})

test('each ZIP file must match one manifest field, with the right type and no inline duplicate', () => {
  const note = { 'text.md': strToU8('Example terms') }
  const files = { license: 'text.md' }
  assert.equal(archive({ ...demo, files }, note).pack.license, 'Example terms')
  assert.throws(() => submit(zipSync({ 'sub/manifest.json': json(demo) }), true), /missing/)
  assert.throws(() => archive(demo, note), /unused/)
  assert.throws(() => archive({ ...demo, files }), /missing/)
  assert.throws(() => archive({ ...demo, files, license: 'Inline' }, note), /inline/)
  assert.throws(() => archive({ ...demo, files: { ...files, readme: 'text.md' } }, note), /reused/)
  assert.throws(() => archive({ ...demo, files: { cover: 'text.md' } }, note), /wrong type/)
  assert.throws(() => archive({ ...demo, files: { extra: 'text.md' } }, note), Problem)
})

test('the importer checks JSON, UTF-8, reserved keys and invisible control characters before compiling', () => {
  assert.throws(() => submit(strToU8('{')), /Invalid JSON/)
  assert.throws(
    () => archive({ ...header, files: { flags: ['f.json'] } }, { 'f.json': strToU8('[') }),
    /Invalid JSON/,
  )
  const manifest = { ...demo, files: { readme: 'readme.md' } }
  for (const bytes of [Uint8Array.of(0xff), strToU8('hidden\u202e'), strToU8('text\0')]) {
    assert.throws(() => archive(manifest, { 'readme.md': bytes }), Problem)
  }
  assert.throws(() => submit(strToU8('{"description":"hidden\\u200b"}')), /Invalid text/)
  for (const key of ['__proto__', 'prototype', 'constructor', 'a'.repeat(65)]) {
    assert.throws(() => submit(json({ ...demo, [key]: 1 })), /Invalid blueprint field/)
  }
  for (const id of ['prototype', 'constructor'])
    assert.throws(() => submit(json({ ...demo, id })), /valid mod ID/)
})

test('submission size and complexity are bounded separately from the ZIP file count', () => {
  for (const zip of [true, false]) {
    for (const length of [0, MAX_SUBMISSION_BYTES + 1]) {
      assert.throws(() => submit(new Uint8Array(length), zip), { status: 413 })
    }
  }
  assert.throws(() => submit(json({ a: Array(257).fill(0) })), /Too many entries/)
  assert.throws(() => submit(json({ a: Array(128).fill(Array(250).fill(0)) })), /too complex/)
  assert.throws(() => submit(strToU8('{"a":'.repeat(19) + '0' + '}'.repeat(19))), /too complex/)
  assert.throws(() => submit(json({ ...demo, readme: 'a'.repeat(16385) })), Problem)
})

test('ZIP scripts must use supported events, effects and settings and fit the UTF-8 byte budget', () => {
  const script = 'function jump() { decoy(2, 5) } //'
  const compile = (text: string) =>
    archive({ ...header, files: { script: 'main.js' } }, { 'main.js': strToU8(text) })
  const full = script.padEnd(MAX_SCRIPT_BYTES, 'a')
  assert.equal(compile(full).pack.script?.length, MAX_SCRIPT_BYTES)
  assert.throws(() => compile(full.slice(0, -1) + 'é'), /12 KiB/)
  assert.throws(() => compile('function fly() { decoy(2, 5) }'), /event handler/)
  assert.throws(() => compile('function jump() { turn(2) }'), /Unknown effect/)
  assert.throws(() => compile('function jump() { decoy(settings.missing, 5) }'), /Unknown mod setting/)
  assert.throws(() => compile('function jump() { while (pilot.grounded) { mine(1) } }'), /effect or if/)
  const files = { script: ['one.js', 'two.js'] }
  const other = 'function land() { decoy(1, 4) }'
  assert.equal(
    archive({ ...header, files }, { 'one.js': strToU8(script), 'two.js': strToU8(other) }).pack.script,
    script + '\n' + other,
  )
  assert.throws(
    () => archive({ ...header, files }, { 'one.js': strToU8(full), 'two.js': strToU8(other) }),
    /12 KiB/,
  )
  assert.throws(
    () =>
      archive({ ...header, files }, { 'one.js': strToU8(script), 'two.js': strToU8('import "./one.js"') }),
    Problem,
  )
})

test('content must work independently with the base game and can only paint new flags in this pack', () => {
  const flag = JSON.parse(readFileSync('examples/afterglow/flags/prism.json', 'utf8'))
  const existing = Object.values(catalog.flags)[0]
  const art = { flag: flag.id, image: onePixel.toString('base64') }
  assert.throws(() => submit(json(header)), /Include at least one/)
  assert.throws(() => submit(json({ ...demo, version: '1.0' })), Problem)
  assert.throws(() => submit(json({ ...demo, preview: 'stock' })), /PNG cover/)
  assert.throws(() => submit(json({ ...header, flags: [{ ...flag, id: existing.id }] })), /blueprint ID/)
  assert.throws(
    () => submit(json({ ...header, flags: [{ ...flag, appearance: { model: 'monarch' } }] })),
    /supporter model/,
  )
  assert.throws(
    () => submit(json({ ...header, flags: [{ ...flag, code: existing.code }] })),
    /Duplicate flag code/,
  )
  assert.throws(() => submit(json({ ...demo, art: [{ ...art, flag: existing.id }] })), /defined in this pack/)
  assert.throws(() => submit(json({ ...header, flags: [flag], art: [art, art] })), /different flag/)
  assert.throws(() => submit(json({ ...demo, art: Array(17).fill(art) })), Problem)
})

// Construct tiny PNGs with valid CRCs so malformed rows, ordering and format
// tests reach the intended check without a decoder or binary test fixtures.
function chunk(type: string, body: Buffer = Buffer.alloc(0)) {
  const data = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)])
  data.writeUInt32BE(body.length)
  data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4)
  return data
}
function dimensions(width: number, height: number, color = 6) {
  const body = Buffer.alloc(13)
  body.writeUInt32BE(width)
  body.writeUInt32BE(height, 4)
  body[8] = 8
  body[9] = color
  return chunk('IHDR', body)
}
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const end = chunk('IEND')
const pixel = dimensions(1, 1)
const rows = (data: Buffer) => chunk('IDAT', deflateSync(data))
const rgba = rows(Buffer.of(0, 12, 34, 56, 78))
const onePixel = Buffer.concat([signature, pixel, rgba, end])
const note = chunk('tEXt', Buffer.from('Title\0ignored'))
const png = (...parts: Buffer[]) => Buffer.concat([signature, ...parts, end])

test('screenshots require a cover, only use normalized images and stay outside the public index', () => {
  const cover = onePixel.toString('base64')
  const source = png(pixel, note, rgba).toString('base64')
  assert.throws(() => submit(json({ ...demo, screenshots: [source] })), /cover/)
  assert.throws(
    () => submit(json({ ...demo, cover, screenshots: [source, source, source, source] })),
    Problem,
  )
  assert.throws(() => submit(json({ ...demo, cover, screenshots: ['nonsense!'] })), Problem)
  const item = submit(json({ ...demo, cover, screenshots: [source, source, source] }))
  assert.equal(item.info.screenshots, 3)
  assert.deepEqual(item.pack.screenshots, Array(3).fill(item.pack.cover))
  assert.ok(!JSON.stringify(item.info).includes('iVBOR'))
})

test('PCM normalization strips metadata and rejects malformed, encoded, stereo or overlong samples', () => {
  const raw = readFileSync('examples/afterglow/sounds/prism.wav')
  const tagged = Buffer.concat([raw.subarray(0, 36), Buffer.from('LIST\x03\0\0\0abc\0'), raw.subarray(36)])
  tagged.writeUInt32LE(tagged.length - 8, 4)
  assert.deepEqual(normalizeWave(tagged), raw)
  assert.ok(!modWave(tagged.toString('base64')))
  assert.ok(!modWave(' ' + raw.toString('base64')))
  assert.deepEqual(Buffer.from(modWave(raw.toString('base64'))!), raw)
  const bad = (idx: number, value: number) => {
    const b = Buffer.from(raw)
    b.writeUInt16LE(value, idx)
    return b
  }
  const long = Buffer.alloc(44 + 44100 * 6 + 2)
  raw.copy(long)
  long.writeUInt32LE(long.length - 8, 4)
  long.writeUInt32LE(long.length - 44, 40)
  for (const b of [
    bad(0, 0),
    bad(20, 3),
    bad(22, 2),
    bad(24, 12345),
    bad(28, 0),
    bad(32, 1),
    bad(34, 8),
    bad(40, 0),
    long,
    raw.subarray(0, 43),
    Buffer.concat([raw, Buffer.of(0)]),
  ]) {
    assert.throws(() => normalizeWave(b), /PCM/)
    assert.equal(modWave(b.toString('base64')), undefined)
  }
})

test('a sound targets a supported event once and only on a flag from its own package', () => {
  const flag = JSON.parse(readFileSync('examples/afterglow/flags/prism.json', 'utf8'))
  const wave = readFileSync('examples/afterglow/sounds/prism.wav').toString('base64')
  const sample = { flag: flag.id, event: 'fire', wave }
  const audio = (sounds: unknown[]) => submit(json({ ...header, flags: [flag], sounds }))
  assert.equal(audio([sample]).pack.sounds?.[0].wave, wave)
  assert.throws(() => audio([sample, sample]), /different event/)
  assert.throws(() => audio([{ ...sample, flag: Object.keys(catalog.flags)[0] }]), /defined in this pack/)
  assert.throws(() => audio([{ ...sample, event: 'startup' }]), Problem)
  assert.throws(() => audio([{ ...sample, wave: onePixel.toString('base64') }]), /PCM/)
  assert.throws(() => audio(Array(6).fill(sample)), Problem)
})

test('PNG normalization strips metadata and combines split image data without changing RGB or RGBA rows', () => {
  for (const color of [2, 6]) {
    const header = dimensions(1, 5, color)
    const stride = color === 2 ? 4 : 5
    const data = Buffer.alloc(5 * stride, 43)
    for (let i = 0; i < 5; i++) data[i * stride] = i
    const z = deflateSync(data)
    const original = png(header, note, chunk('IDAT', z.subarray(0, 3)), chunk('IDAT', z.subarray(3)), note)
    const clean = normalizePng(original, false)
    assert.deepEqual(clean, png(header, chunk('IDAT', deflateSync(data, { level: 3 }))))
    assert.deepEqual(normalizePng(clean, false), clean)
  }
})

test('PNG decoding enforces per-use dimensions, scanline sizes and filter types', () => {
  for (const cover of [false, true]) {
    const [w, h] = cover ? [1280, 720] : [512, 512]
    const body = rows(Buffer.alloc((1 + w * 4) * h))
    assert.ok(normalizePng(png(dimensions(w, h), body), cover))
    for (const invalid of [dimensions(w + 1, h), dimensions(w, h + 1), dimensions(0, h)]) {
      assert.throws(() => normalizePng(png(invalid, body), cover), /must fit/)
    }
  }
  for (const bad of [Buffer.alloc(4), Buffer.alloc(65536), Buffer.of(5, 0, 0, 0, 0)]) {
    assert.throws(() => normalizePng(png(pixel, rows(bad)), false), Problem)
  }
})

test('inline cover and flag images require canonical Base64 even if permissive decoding would work', () => {
  const flag = JSON.parse(readFileSync('examples/afterglow/flags/prism.json', 'utf8'))
  const valid = onePixel.toString('base64')
  const withFlag = (image: string) =>
    submit(json({ ...header, flags: [flag], art: [{ flag: flag.id, image }] }))
  assert.equal(withFlag(valid).pack.art?.[0].flag, flag.id)
  for (const image of [valid + '!', valid.slice(0, 8) + ' ' + valid.slice(8), valid + '=']) {
    assert.deepEqual(Buffer.from(image, 'base64'), onePixel)
    assert.throws(() => submit(json({ ...demo, cover: image })), Problem)
    assert.throws(() => withFlag(image), Problem)
  }
})

test('both JSON and ZIP reject corrupt PNGs, animation, unsupported formats and malformed chunks', () => {
  const corrupt = Buffer.from(onePixel)
  corrupt[corrupt.length - 1] ^= 1
  const malformed = [
    Buffer.from('wrong format'),
    corrupt,
    onePixel.subarray(0, -1),
    Buffer.concat([onePixel, note]),
    png(pixel),
    png(rgba),
    png(pixel, pixel, rgba),
    png(pixel, rgba, note, rgba),
    png(pixel, rgba, rgba),
    png(pixel, rgba, chunk('IDAT', Buffer.of(1))),
    png(pixel, chunk('IDAT', Buffer.of(1))),
    png(dimensions(1, 1, 3), rgba),
    png(pixel, ...Array(510).fill(note), rgba),
    ...['acTL', 'fcTL', 'fdAT', 'tRNS', 'TEST'].map((type) => png(pixel, chunk(type), rgba)),
  ]
  const manifest = { ...demo, files: { cover: 'cover.png' } }
  assert.equal(archive(manifest, { 'cover.png': onePixel }).info.cover, true)
  for (const bytes of malformed) {
    assert.throws(() => archive(manifest, { 'cover.png': bytes }), /Invalid PNG/)
    assert.throws(() => submit(json({ ...demo, cover: bytes.toString('base64') })), /Invalid PNG/)
  }
})
