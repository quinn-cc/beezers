import { readFileSync } from 'node:fs'
import { checkUpdate, newer } from '../native/src/updates.js'
import { version } from '../src/shared/version.mjs'

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
if (lock.version !== version || lock.packages[''].version !== version)
  throw Error('Keep package.json and package-lock.json at the same release version.')
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version)
  throw Error(`The release tag must match v${version}.`)

// All desktop installers share one signed version. Ask the actual updater
// for the published build, even if this checkout already has a newer one.
const stable = await checkUpdate('windows', AbortSignal.timeout(6000), '0.0.0').catch(() => undefined)
if (!stable) {
  console.warn('::warning::Could not verify the stable update feed. Check its version before publishing.')
} else if (!newer(version, stable.version)) {
  throw Error(
    `Stable is ${stable.version}. Installed clients cannot upgrade to ${version}. Run npm version patch --no-git-tag-version and commit both package files.`,
  )
} else {
  console.log(`Beezers ${stable.version} → ${version} is a desktop upgrade.`)
}
