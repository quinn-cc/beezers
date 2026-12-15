import { build } from 'esbuild'
export async function bundleGame(tmp) {
  const main = tmp + '/game.cjs'
  await build({
    entryPoints: ['native/src/main.ts'],
    banner: {
      js: "if(process.env.BEEZERS_TRACE_STARTUP==='1')console.log('Beezers loaded the application bundle.')",
    },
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

  return main
}
