// Create a self-contained local observer. No server route, spectator socket
// or connection to a live room can expose the intentions of a human player.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { loadCatalog } from '../../src/server/catalog.js'

const { catalog } = loadCatalog()
const result = await build({
  entryPoints: ['scripts/bot-lab/observer.ts'],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
  legalComments: 'inline',
})
const path = resolve('artifacts/Beezers-tactics.html')
const template = readFileSync('scripts/bot-lab/observer.html', 'utf8')
const font = readFileSync(
  'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2',
  'base64',
)
const html = template
  .replace('FONT_DATA', () => font)
  .replace('CATALOG_DATA', () => JSON.stringify(catalog).replace(/</g, '\\u003c'))
  .replace('OBSERVER_CODE', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
mkdirSync('artifacts', { recursive: true })
writeFileSync(path, html)
console.log('Open', pathToFileURL(path).href)
