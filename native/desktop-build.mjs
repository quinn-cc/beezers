import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const desktopName = 'Beezers-Desktop'
export const desktopDirectory = resolve(
  import.meta.dirname,
  '..',
  process.env.BEEZERS_DESKTOP_DIR || join('artifacts', desktopName),
)
export const desktopExecutable = join(desktopDirectory, 'Beezers')

// npm run native:run and the package checks resolve the same executable.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = spawnSync(desktopExecutable, process.argv.slice(2), { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
