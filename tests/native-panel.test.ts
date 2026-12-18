import assert from 'node:assert/strict'
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readPanel } from '../native/src/panel-surface.js'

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
