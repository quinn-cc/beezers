import { pack } from './pack-assets.mjs'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync, writeFileSync, renameSync, chmodSync, readdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
if (process.platform !== 'linux' || process.arch !== 'x64')
  throw Error('Build the Linux x64 package on Linux x64')
const tmp = resolve('artifacts/.native'),
  sdk = join(tmp, 'sdk/usr')
const out = resolve(process.env.VULKAN_OUT || 'artifacts/Beezers-Vulkan')
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' })
const local = (name) => resolve('node_modules/.bin', name)
mkdirSync(tmp, { recursive: true })
if (!process.argv.includes('--relink')) {
  run(process.execPath, ['native/icons.mjs'])
  run(process.execPath, ['native/view.mjs'])
  run(local('tsc'), ['-p', 'native'])
  run(process.execPath, ['--import', 'tsx', 'native/shaders.ts'])
  const includes = [
    tmp,
    process.env.NODE_INCLUDE || resolve(dirname(process.execPath), '../include/node'),
    '/usr/include/node',
    sdk + '/include',
    sdk + '/include/x86_64-linux-gnu',
  ]
  run(process.env.CXX || 'g++', [
    '-std=c++20',
    '-O3',
    '-fPIC',
    '-Wall',
    '-Wextra',
    '-Wno-missing-field-initializers',
    ...includes.map((p) => '-I' + p),
    '-shared',
    ...readdirSync('native/gpu')
      .filter((n) => n.endsWith('.cpp'))
      .map((n) => 'native/gpu/' + n),
    '-o',
    tmp + '/graphics.tmp',
    '-l:libvulkan.so.1',
    '-l:libSDL2-2.0.so.0',
    '-pthread',
  ])
  renameSync(tmp + '/graphics.tmp', tmp + '/sky.node')
}
const main = tmp + '/game.cjs'
await build({
  entryPoints: ['native/src/main.ts'],
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  bundle: true,
  external: ['vite', 'bufferutil', 'utf-8-validate', '@napi-rs/canvas'],
  outfile: main,
  define: { 'process.env.NODE_ENV': '"production"' },
})
await build({
  entryPoints: ['native/src/painter.ts'],
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  bundle: true,
  external: ['@napi-rs/canvas'],
  outfile: tmp + '/hud.cjs',
})
const blob = tmp + '/sky.blob'
writeFileSync(
  tmp + '/sea.json',
  JSON.stringify({ main, output: blob, assets: pack(tmp), disableExperimentalSEAWarning: true }),
)
run(process.execPath, ['--experimental-sea-config', tmp + '/sea.json'])
const exe = tmp + '/Beezers'
copyFileSync(process.execPath, exe)
chmodSync(exe, 0o755)
run(process.execPath, [
  resolve('native/node_modules/postject/dist/cli.js'),
  exe,
  'NODE_SEA_BLOB',
  blob,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
])

// Keep the installation directory stable. An open terminal can continue
// using ./Beezers while a running process keeps its original executable.
mkdirSync(out, { recursive: true })
copyFileSync('native/README.md', join(tmp, 'README.md'))
for (const file of ['LICENSES.txt', 'README.md', 'Beezers']) {
  const staged = join(out, '.' + file + '.' + process.pid + '.tmp')
  copyFileSync(join(tmp, file), staged)
  if (file === 'Beezers') chmodSync(staged, 0o755)
  renameSync(staged, join(out, file))
}
console.log('Built ' + join(out, 'Beezers'))
