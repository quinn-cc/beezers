import { build } from 'esbuild'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
const tmp = resolve('artifacts/.native'),
  sdk = tmp + '/sdk/usr'
const gtkIncludes = [
  'glib-2.0',
  'gtk-3.0',
  'cairo',
  'pango-1.0',
  'harfbuzz',
  'freetype2',
  'gdk-pixbuf-2.0',
  'atk-1.0',
  'webkitgtk-4.1',
  'libsoup-3.0',
]
const gtkLibs = [
  'webkit2gtk-4.1.so.0',
  'javascriptcoregtk-4.1.so.0',
  'gtk-3.so.0',
  'gdk-3.so.0',
  'gobject-2.0.so.0',
  'glib-2.0.so.0',
  'gio-2.0.so.0',
  'cairo.so.2',
]
const gtkFlags = [
  ...['/usr', sdk].flatMap((base) => [
    ...gtkIncludes.map((dir) => '-I' + base + '/include/' + dir),
    '-I' + base + '/lib/x86_64-linux-gnu/glib-2.0/include',
  ]),
  ...gtkLibs.map((file) => '-l:lib' + file),
]
await build({
  entryPoints: ['native/src/view.tsx'],
  platform: 'browser',
  format: 'iife',
  target: 'safari16',
  bundle: true,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  external: ['/art/*'],
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl' },
  minify: true,
  outfile: tmp + '/view.js',
  define: { 'process.env.NODE_ENV': '"production"' },
})
if (!process.argv.includes('--styles')) {
  execFileSync(
    process.env.CXX || 'g++',
    [
      '-std=c++20',
      '-O2',
      '-Wall',
      '-Wextra',
      '-Wno-deprecated-declarations',
      '-Wno-missing-field-initializers',
      'native/interface.cpp',
      '-o',
      tmp + '/beezers-ui',
      ...gtkFlags,
    ],
    { stdio: 'inherit' },
  )
}
