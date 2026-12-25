import { createRequire } from 'node:module'
import { isSea } from 'node:sea'
import { desktopStage } from './failure.js'
import { unpack } from './resources.js'
import { resolve, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'

if (process.env.BEEZERS_TRACE_STARTUP === '1') console.log('Beezers loaded the application bundle.')
export const bundled = isSea() || !!process.env.BEEZERS_BUNDLE
desktopStage('assets')
export const home = unpack()
export const assets = bundled ? join(home, 'web') : resolve('public')
export const content = process.env.CONTENT_DIR
  ? resolve(process.env.CONTENT_DIR)
  : bundled
    ? join(home, 'content')
    : resolve('content')
export const loadLocal = createRequire(join(bundled ? home : resolve('native'), 'package.json'))
// Only two faces are needed for the procedural signs and instruments.
// Opening every user font on the render thread also slows startup.
process.env.DISABLE_SYSTEM_FONTS_LOAD = '1'
if (process.env.BEEZERS_TRACE_STARTUP === '1') console.log('Loading Skia')
export const canvas = loadLocal('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
for (const [file, name] of [
  ['barlow', 'Barlow'],
  ['display', 'Barlow Condensed'],
]) {
  if (!canvas.GlobalFonts.registerFromPath(join(assets, 'downloads', file + '.woff2'), name))
    throw Error('Missing menu typeface ' + name)
}

if (process.env.BEEZERS_TRACE_STARTUP === '1') console.log('Loaded Skia and typefaces')
// Reuse the game's procedural mask, flag cloth and sign builders. Skia
// supplies 2D drawing and image decoding only. Vulkan draws the world.
Object.assign(globalThis, {
  window: { devicePixelRatio: 1, matchMedia: () => ({ matches: false }) },
  document: {
    createElement: (name: string) => {
      if (name !== 'canvas') throw Error('Unsupported drawing element ' + name)
      return canvas.createCanvas(1, 1)
    },
  },
  Path2D: canvas.Path2D,
  ImageData: canvas.ImageData,
})
const pending = new Set<Promise<void>>()
const errors: string[] = []
const origins = new WeakMap<object, string>()
export const assetOf = (image: object) => origins.get(image)
THREE.ImageLoader.prototype.load = function (url, onLoad, _onProgress, onError) {
  // The catalog may come from a remote host. Never load its paths directly.
  if (!/^\/art\/(?:(?:sky\/)?[a-z0-9-]{1,48}\.webp|bzw\/[a-f0-9]{64}\.(?:png|jpg|webp))$/.test(url))
    throw Error('Unexpected art path')
  const result = new canvas.Image()
  const task = readFile(join(assets, url))
    .then(async (data) => {
      const image = await canvas.loadImage(data)
      origins.set(image, url)
      onLoad?.(image as unknown as HTMLImageElement)
    })
    .catch((error: Error) => {
      errors.push(url + ' ' + error.message)
      onError?.(error)
    })
  pending.add(task)
  void task.finally(() => pending.delete(task))
  return result as unknown as HTMLImageElement
}
export async function assetsReady() {
  while (pending.size) await Promise.all([...pending])
  if (errors.length) throw Error('Missing local artwork ' + errors.splice(0).join(', '))
}
