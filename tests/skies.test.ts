import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadCatalog } from '../src/server/catalog.js'
import { styleSchema } from '../src/shared/content.js'
import * as THREE from 'three'
import { SkyTransfer } from '../src/client/render/gpu/sky-transfer.js'
import { skyWidth } from '../src/client/render/sky.js'
const { catalog } = loadCatalog()

test('all stock skies have 8K and 4K WebP bands at the same aspect and respect device limits', () => {
  const unique = new Set<string>()
  for (const { style } of Object.values(catalog.maps)) {
    const key = style.panorama?.texture ?? style.biome
    unique.add(key)
    for (const [size, width] of [
      ['8k', 8192],
      ['4k', 4096],
    ] as const) {
      const data = readFileSync('public/art/sky/' + key + '-' + size + '.webp')
      assert.equal(data.toString('ascii', 0, 4), 'RIFF')
      assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ')
      assert.equal(data.readUInt32LE(4) + 8, data.length)
      assert.equal(data.readUInt16LE(26) & 16383, width)
      assert.equal(data.readUInt16LE(28) & 16383, (width * 3) / 32)
    }
  }
  assert.equal(unique.size, 4)
  assert.equal(skyWidth(true, 16384), 4096)
  assert.equal(skyWidth(false, 4096), 4096)
  assert.equal(skyWidth(false, 8192), 8192)
})
test('a custom panorama is a bounded local art key and map placement is optional', () => {
  const { style } = Object.values(catalog.maps)[0]
  assert.ok(styleSchema.safeParse({ ...style, panorama: undefined }).success)
  assert.ok(
    styleSchema.safeParse({ ...style, panorama: { texture: 'rainfall', heading: -42, horizon: 0.344 } })
      .success,
  )
  for (const p of [
    { texture: '../outer' },
    { texture: 'https://example.org/a' },
    { heading: 4096 },
    { horizon: 0 },
    { verticalScale: -5 },
  ]) {
    assert.equal(styleSchema.safeParse({ ...style, panorama: p }).success, false)
  }
})
function skyFixture() {
  const fences = new Set<WebGLSync>()
  const sent: number[][] = []
  const map = new THREE.DataTexture(new Uint8Array(8192 * 131 * 4), 8192, 131)
  const driver = {
    ready: false,
    lost: false,
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    TIMEOUT_EXPIRED: 2,
    ALREADY_SIGNALED: 3,
    isContextLost: () => driver.lost,
    fenceSync(condition: number, flags: number) {
      assert.deepEqual([condition, flags], [1, 0])
      const fence = {} as WebGLSync
      fences.add(fence)
      return fence
    },
    clientWaitSync(fence: WebGLSync, flags: number, timeout: number) {
      assert.ok(fences.has(fence))
      assert.deepEqual([flags, timeout], [0, 0], 'upload polling must never wait')
      return driver.ready ? driver.ALREADY_SIGNALED : driver.TIMEOUT_EXPIRED
    },
    deleteSync(fence: WebGLSync) {
      assert.ok(fences.delete(fence))
    },
  }
  const renderer = {
    getContext: () => driver,
    state: { pixelStorei() {} },
    initTexture(texture: THREE.DataTexture) {
      assert.equal(texture, map)
      assert.equal(texture.source.dataReady, false)
    },
    copyTextureToTexture(
      strip: THREE.DataTexture,
      dest: THREE.DataTexture,
      _rect: null,
      offset: THREE.Vector2,
    ) {
      assert.equal(dest, map)
      const bytes = strip.image.data as Uint8Array
      assert.equal(bytes.buffer, (map.image.data as Uint8Array).buffer)
      assert.equal(bytes.byteOffset, offset.y * 8192 * 4)
      assert.ok(bytes.byteLength <= 2 * 1024 * 1024)
      sent.push([offset.y, strip.image.height, Number(dest.mipmapsAutoUpdate)])
    },
  } as unknown as THREE.WebGLRenderer
  return { renderer, map, driver, fences, sent, transfer: new SkyTransfer(map) }
}

test('a busy GPU defers additional sky strips and generates mip levels only on the last row', () => {
  const { renderer, map, driver, fences, sent, transfer } = skyFixture()
  for (let i = 0; i < 12; i++) assert.equal(transfer.advance(renderer), false)
  assert.deepEqual(sent, [
    [0, 64, 0],
    [64, 64, 0],
  ])
  assert.equal(map.source.dataReady, false)
  assert.equal(fences.size, 2)
  driver.ready = true
  assert.equal(transfer.advance(renderer), true)
  assert.deepEqual(sent[2], [128, 3, 1])
  assert.equal(map.source.dataReady, true)
  assert.equal(fences.size, 0)
})

test('cancelled sky strips release their fences and a restored context starts from row zero', () => {
  const { renderer, map, driver, fences, sent, transfer } = skyFixture()
  let releases = 0
  map.addEventListener('dispose', () => releases++)
  transfer.advance(renderer)
  transfer.reset()
  assert.equal(releases, 1)
  assert.equal(fences.size, 0)
  transfer.advance(renderer)
  driver.lost = true
  fences.clear() // WebGL discarded the previous context's objects
  assert.equal(transfer.advance(renderer), false)
  transfer.reset()
  assert.equal(releases, 2)
  driver.lost = false
  driver.ready = true
  assert.equal(transfer.advance(renderer), false)
  assert.deepEqual(sent, [
    [0, 64, 0],
    [0, 64, 0],
    [0, 64, 0],
  ])
  assert.equal(transfer.advance(renderer), false)
  assert.equal(transfer.advance(renderer), true)
  assert.equal(fences.size, 0)
})
