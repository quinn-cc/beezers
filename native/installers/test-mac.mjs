import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { join, dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

import { appName } from '../../src/shared/version.mjs'

if (process.platform !== 'darwin') throw Error('Run this installer check on macOS.')
// portable.mjs checks the staged app before pkgbuild. CI then calls this
// without arguments to check the copy installed by the finished package.
const bin = process.argv[2] ?? join('/Applications', appName + '.app', 'Contents', 'MacOS', 'Beezers')
const engine = join(dirname(bin), 'bee-engine')
console.log('Checking the bundled node runtime')
const version = spawnSync(engine, ['--version'], { encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL' })
assert.equal(version.status, 0, version.stderr || version.error?.message)
console.log(version.stdout.trim(), '· checking ' + bin)
const game = spawn(bin, ['--help'], {
  stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, BEEZERS_NO_DIALOG: '1', BEEZERS_TRACE_STARTUP: '1' },
})
let output = ''
game.stdout.setEncoding('utf8').on('data', (chunk) => {
  output += chunk
  process.stdout.write(chunk)
})
const watchdog = setTimeout(() => {
  const path = join(tmpdir(), 'beezers-startup-' + game.pid + '.txt')
  console.error('Launcher stalled. Checking the Beezers main thread.')
  const result = spawnSync('/usr/bin/sample', [String(game.pid), '1', '-file', path], {
    timeout: 8000,
    killSignal: 'SIGKILL',
  })
  if (result.status === 0)
    console.error(
      readFileSync(path, 'utf8')
        .split('Call graph:')
        .at(-1)
        .split('Binary Images:')[0]
        .split('\n')
        .filter(
          (line) =>
            !line.includes('Builtins_InterpreterEntry') &&
            !line.includes('Builtins_JSEntry') &&
            !line.includes('Builtins_Call'),
        )
        .map((line) => line.trim().replace(/^\+\s+/, ''))
        .join('\n')
        .slice(0, 20000),
    )
  game.kill('SIGKILL')
}, 20000)
const [exit, signal] = await once(game, 'close')
clearTimeout(watchdog)
assert.equal(exit, 0, 'Launcher stopped with ' + (signal || exit))
assert.match(output, /Beezers.*Vulkan/)
console.log('Verified launcher, bundled runtime and native module loading.')
