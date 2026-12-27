import assert from 'node:assert/strict'
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { panelRaster, panelSize, readPanel } from '../native/src/panel-surface.js'

test('the match HUD keeps its original layout independently of the desktop menu', () => {
  assert.deepEqual(panelSize(1280, 720), { width: 1280, height: 720 })
  assert.deepEqual(panelSize(2400, 1350), { width: 1600, height: 900 })
  assert.deepEqual(panelSize(2880, 1800), { width: 1600, height: 1000 })
  assert.deepEqual(panelSize(3840, 2160), { width: 1600, height: 900 })
  assert.deepEqual(panelSize(5120, 1440), { width: 3200, height: 900 })
  for (const [w, h] of [
    [2559, 1599],
    [800, 1280],
    [3440, 1440],
    [1890, 980],
  ]) {
    const size = panelSize(w, h)
    assert.ok(Math.abs(size.width - (size.height * w) / h) <= 1)
    assert.ok(size.width <= w && size.height <= h)
  }
})

test('retained native panels copy only damaged rows and reset on resize', () => {
  const directory = mkdtempSync(join(tmpdir(), 'beezers-panel-'))
  const fd = openSync(join(directory, 'pixels'), 'wx+', 0o600)
  const size = { width: 2, height: 3 }
  const bytes = 4 * size.width * size.height
  try {
    const image = new Uint8Array(bytes).fill(1)
    writeSync(fd, image, 0, bytes, 0)
    const first = readPanel(fd, size, undefined, 1)
    assert.deepEqual(first.pixels, image)

    // Distinguish a true partial read from an accidental full-surface copy.
    writeSync(fd, image.fill(2), 0, bytes, 0)
    const next = readPanel(fd, { ...size, firstRow: 1, endRow: 2 }, first, 2)
    assert.equal(next.pixels, first.pixels)
    assert.deepEqual(next.pixels, new Uint8Array(bytes).fill(1).fill(2, 8, 16))
    assert.equal(next.serial, 2)
    const resized = readPanel(fd, { width: 3, height: 2, firstRow: 0, endRow: 1 }, next, 3)
    assert.deepEqual(resized.pixels, image)
    writeSync(fd, image.fill(3), 0, bytes, 0)
    assert.deepEqual(readPanel(fd, resized, resized, 4).pixels, image)
    assert.throws(() => readPanel(fd, { width: 3, height: 3 }, resized, 5), /incomplete/)
    for (const [firstRow, endRow] of [
      [-1, 1],
      [1, 1],
      [2, 1],
      [0, 4],
      [0.5, 2],
      [1, NaN],
    ])
      assert.throws(() => readPanel(fd, { ...size, firstRow, endRow }, first, 6), /dimensions/)
  } finally {
    closeSync(fd)
    rmSync(directory, { recursive: true, force: true })
  }
})

test('resizing a desktop lobby uses the browser viewport at the current display scale', () => {
  assert.deepEqual(panelRaster(1600, 900), { width: 1600, height: 900, zoom: 1 })
  for (const [w, h, scale, cssWidth, cssHeight] of [
    [1280, 720, 1, 1280, 720],
    [1920, 1080, 1, 1920, 1080],
    [1933, 1061, 1, 1933, 1061],
    [2133, 1200, 2133 / 1600, 1600, 900],
    [2560, 1600, 4 / 3, 1920, 1200],
    [2560, 1440, 1.25, 2048, 1152],
    [3840, 2160, 1, 3840, 2160],
    [3840, 2160, 2, 1920, 1080],
  ]) {
    const { width, height, zoom } = panelRaster(w, h, scale)
    assert.deepEqual([width, height], [w, h])
    assert.ok(Math.abs(width / zoom - cssWidth) <= 1)
    assert.ok(Math.abs(height / zoom - cssHeight) <= 1)
    const hud = panelRaster(w, h, 'hud')
    assert.ok(Math.abs(width / hud.zoom - panelSize(w, h).width) <= 1)
    assert.deepEqual(panelRaster(w, h, scale), { width, height, zoom })
  }
  assert.deepEqual(panelRaster(7680, 4320), panelRaster(3840, 2160))
  assert.deepEqual(panelRaster(7680, 4320, 4), panelRaster(3840, 2160, 2))
})
