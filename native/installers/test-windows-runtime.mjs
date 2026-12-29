// Run with the *installed* node.exe. CI machines already have Visual Studio
// installed, so a successful require alone cannot prove a clean PC will work.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'

const root = dirname(process.execPath)
const load = createRequire(join(root, 'game.cjs'))
load('./beezers.node')
load('@napi-rs/canvas')
load('@napi-rs/keyring')
const modules = process.report.getReport().sharedObjects
for (const name of ['sdl2.dll', 'vulkan-1.dll', 'vcruntime140.dll']) {
  const path = modules.find((file) => basename(file).toLowerCase() === name)
  assert.ok(path, 'The installed game did not load ' + name)
  assert.equal(
    realpathSync.native(path).toLowerCase(),
    realpathSync.native(join(root, name)).toLowerCase(),
    'The installed game loaded ' + name + ' from outside its resources folder',
  )
}
console.log('Verified app-local Windows dependencies for the renderer, canvas and keyring.')
