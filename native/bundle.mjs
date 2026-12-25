import { build } from 'esbuild'
export async function bundleGame(tmp) {
  const main = tmp + '/game.cjs'
  await build({
    entryPoints: ['native/src/launch.ts'],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    bundle: true,
    external: ['vite', 'bufferutil', 'utf-8-validate', '@napi-rs/canvas'],
    outfile: main,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' },
  })
  await build({
    entryPoints: ['src/server/community/mod-worker.ts'],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    bundle: true,
    outfile: tmp + '/mod-worker.cjs',
  })

  return main
}
