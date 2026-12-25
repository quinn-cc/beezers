import { readFileSync, writeFileSync, readdirSync, lstatSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { createHash } from 'node:crypto'

import { verifySounds } from '../scripts/verify-sounds.mjs'
export function pack(tmp, portable = false) {
  verifySounds('dist/web/sounds')
  const files = Object.create(null)
  function add(name, input, keep) {
    const stat = lstatSync(input)
    if (stat.isDirectory()) {
      for (const path of readdirSync(input).sort()) add(name + '/' + path, join(input, path), keep)
      return
    }
    if (!stat.isFile()) throw Error('Unexpected file in package ' + input)
    if (!keep || keep.test(name)) files[name] = resolve(input)
  }
  // Include the game and local browser entry point. The standalone gallery
  // and effects preview live in their separate downloads.
  add('content', 'content', /\.json$/)
  add(
    'web',
    'dist/web',
    /^web\/(?:licenses\.txt|sounds\/[\w.-]+\.(?:wav|txt)|assets\/.+\.(?:js|css|woff2?|png)|art\/(?:.+\.(?:webp|bin)|bzw\/[a-f0-9]{64}\.(?:png|jpg))|[a-z-]+\.svg|sky-worker\.js|(?:community|index)\.html|downloads\/[a-z.0-9-]+)$/,
  )
  add('shaders', join(tmp, 'shaders'), /\.spv$/)
  for (const name of ['afterglow.beezers.zip', 'beezers-mod-reference.zip'])
    add('web/examples/' + name, 'dist/web/examples/' + name)
  for (const name of [
    'mod-worker.cjs',
    portable ? 'game.cjs' : 'beezers-ui',
    'view.js',
    'view.css',
    'beezers.node',
  ])
    add(name, join(tmp, name))
  const suffix = process.platform === 'win32' ? '-msvc' : process.platform === 'linux' ? '-gnu' : ''
  const bindings = ['canvas', 'keyring']
  for (const binding of bindings)
    for (const packageName of [binding, [binding, process.platform, process.arch].join('-') + suffix]) {
      const name = 'node_modules/@napi-rs/' + packageName
      add(name, join('native', name), /(?:\.js|\.node|\/package\.json|\/LICENSE)$/)
    }
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const licenses = [
    'Beezers · software notices\n',
    readFileSync('LICENSE', 'utf8'),
    ...['NOTICE.txt', 'MPL-2.0.txt'].map((name) => readFileSync(join('dist/web/sounds', name), 'utf8')),
  ]
  const nodeLicense = [
    process.env.NODE_LICENSE,
    resolve(dirname(process.execPath), 'LICENSE'),
    resolve(dirname(process.execPath), '../LICENSE'),
    '/usr/share/doc/nodejs/LICENSE',
  ].find((file) => file && existsSync(file))
  if (!nodeLicense) throw Error('Set NODE_LICENSE to the license file supplied with your Node distribution.')
  licenses.push('Node.js ' + process.version, readFileSync(nodeLicense, 'utf8'))
  for (const name of Object.keys(manifest.dependencies))
    licenses.push(
      name + ' ' + manifest.dependencies[name],
      readFileSync('node_modules/' + name + '/LICENSE', 'utf8'),
    )
  for (const binding of bindings)
    licenses.push(
      '@napi-rs/' + binding,
      readFileSync('native/node_modules/@napi-rs/' + binding + '/LICENSE', 'utf8'),
    )
  writeFileSync(join(tmp, 'LICENSES.txt'), licenses.join('\n\n'))
  add('LICENSES.txt', join(tmp, 'LICENSES.txt'))
  const index = Object.entries(files).map(([path, input]) => {
    const data = readFileSync(input)
    return { path, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  })
  writeFileSync(join(tmp, 'assets.json'), JSON.stringify(index))
  files.index = join(tmp, 'assets.json')
  return files
}
