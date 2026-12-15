import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, availableParallelism } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'

// The generated, compressed field ships in public/art. Only rebaking it
// needs a C++17 compiler. Parallel relaxation is optional.
const temp = mkdtempSync(join(tmpdir(), 'skytreads-heat-'))
try {
  const binary = join(temp, process.platform === 'win32' ? 'flow.exe' : 'flow')
  const output = join(temp, 'plume.rg')
  const compiler = process.env.CXX || 'g++'
  const parallel = process.env.PARALLEL !== '0' && process.platform !== 'darwin'
  execFileSync(
    compiler,
    [
      '-std=c++17',
      '-O3',
      '-ffp-contract=off',
      ...(parallel ? ['-fopenmp'] : []),
      'scripts/pyro/flow.cpp',
      '-o',
      binary,
    ],
    { stdio: 'inherit' },
  )
  execFileSync(binary, [output], {
    stdio: 'inherit',
    env: { ...process.env, OMP_NUM_THREADS: String(Math.min(8, availableParallelism())) },
  })
  const bytes = readFileSync(output)
  if (bytes.length !== 256 * 256 * 192 * 2) throw Error('Unexpected plume dimensions')
  // Five bits per field, interpolated in space and time by the shader.
  // The last sixteen tiles are cool smoke. They share a depth slab.
  for (let i = 0; i < bytes.length; i += 2) {
    bytes[i] = Math.min(255, Math.round(bytes[i] / 8) * 8)
    bytes[i + 1] = i < 2 * 256 * 256 * 128 && bytes[i] ? Math.min(255, Math.round(bytes[i + 1] / 8) * 8) : 0
  }
  const packed = gzipSync(bytes, { level: 9 })
  writeFileSync('public/art/plume.bin', packed)
  console.log('Wrote', packed.length, 'bytes of flow data')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
