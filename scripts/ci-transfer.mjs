// Transfer files between release runners in a private, run-specific draft.
// No branch names, release names or paths are accepted from the caller.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, statSync, mkdirSync, appendFileSync, copyFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const {
  GITHUB_REPOSITORY: repo,
  GITHUB_RUN_ID: run,
  GITHUB_REF: ref,
  GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: event,
  BEEZERS_DRAFT: draft,
} = process.env
const candidate = event === 'workflow_dispatch' && process.env.NIGHTLY !== 'true' && ref === 'refs/heads/main'
const tag = (candidate ? 'candidate-' : 'ci-') + run
if (
  repo !== 'quinn-cc/beezers' ||
  !/^[1-9]\d+$/.test(run) ||
  !/^[a-f0-9]{40}$/.test(sha) ||
  ref !== 'refs/heads/main' ||
  !['workflow_dispatch', 'schedule'].includes(event)
)
  throw Error('Release transfers require a trusted Beezers build.')

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const api = (method, path, ...args) => {
  const output = gh('api', '--method', method, 'repos/' + repo + (path ? '/' + path : ''), ...args)
  return output && JSON.parse(output)
}
function validate(info) {
  if (
    !info?.draft ||
    info.tag_name !== tag ||
    info.target_commitish !== sha ||
    (draft && String(info.id) !== draft)
  )
    throw Error('The draft must match this exact build.')
  return info
}
async function digest(path) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return 'sha256:' + hash.digest('hex')
}
function release() {
  if (!/^[1-9]\d+$/.test(draft)) throw Error('Missing draft identifier.')
  return validate(api('GET', 'releases/' + draft))
}
function archive(name, root, files = ['.']) {
  if (!files.length) throw Error('Missing archive inputs for ' + name)
  mkdirSync('artifacts/transfer', { recursive: true })
  const file = 'artifacts/transfer/' + name + '.tar.gz'
  execFileSync('tar', ['-czf', file, '-C', root, ...files])
  return file
}
const folder = 'artifacts/releases'
const installers = {
  linux: ['Beezers-Linux-x64.run', 'Beezers-Linux-x64.deb'],
  windows: ['Beezers-Windows-x64.exe'],
  macos: ['Beezers-macOS-arm64.pkg'],
}
const [verb, target] = process.argv.slice(2)
const shaders = 'artifacts/.native/shaders'
const android = 'artifacts/phones/android'
const reports = 'artifacts/smoke'
function filesFor(group) {
  if (Object.hasOwn(installers, group)) return installers[group].map((name) => join(folder, name))
  switch (group) {
    case 'host':
      mkdirSync('artifacts/transfer', { recursive: true })
      copyFileSync('artifacts/Beezers.zip', 'artifacts/transfer/Beezers-Server.zip')
      return [
        'artifacts/transfer/Beezers-Server.zip',
        archive(
          'shaders',
          shaders,
          readdirSync(shaders).filter((name) => name.endsWith('.spv')),
        ),
      ]
    case 'android':
      return [archive('android', android)]
    case 'ios':
      return [archive('ios', 'artifacts/phones/ios')]
    case 'android-lint': {
      const root = 'mobile/android/app/build/reports'
      return [
        archive(
          group,
          root,
          readdirSync(root).filter((file) => file.startsWith('lint-results-release.')),
        ),
      ]
    }
    case 'ios-checks':
    case 'android-checks':
      return [archive(group, reports)]
    default:
      throw Error('Unknown file set.')
  }
}
async function verify(info, file) {
  const asset = info.assets.find((a) => a.name === basename(file))
  if (
    !asset ||
    asset.state !== 'uploaded' ||
    asset.size !== statSync(file).size ||
    asset.digest !== (await digest(file))
  )
    throw Error('Release file check failed for ' + basename(file))
}
async function upload(files) {
  release()
  gh('release', 'upload', tag, '--repo', repo, '--clobber', ...files)
  // The asset listing can lag the upload response very briefly.
  for (let i = 0; ; i++) {
    try {
      const info = release()
      for (const file of files) await verify(info, file)
      return Object.fromEntries(
        files.map((file) => [basename(file), info.assets.find((a) => a.name === basename(file)).digest]),
      )
    } catch (error) {
      if (i >= 3) throw error
      await wait(1500)
    }
  }
}
async function download(names, dir) {
  const info = release()
  // Job outputs pin each input before another runner extracts or signs it.
  // A draft can be edited by collaborators after a successful upload.
  const expected = Object.assign({}, ...JSON.parse(process.env.BEEZERS_DIGESTS))
  for (const name of names) {
    if (!expected[name] || info.assets.find((a) => a.name === name)?.digest !== expected[name])
      throw Error('File changed since the build job verified ' + name)
  }
  mkdirSync(dir, { recursive: true })
  gh(
    'release',
    'download',
    tag,
    '--repo',
    repo,
    '--dir',
    dir,
    '--clobber',
    ...names.flatMap((name) => ['--pattern', name]),
  )
  for (const name of names) await verify(info, join(dir, name))
}
switch (verb) {
  case 'init': {
    if (!api('GET', '').private) throw Error('Draft transfer only applies to the private repository.')
    const existing = api('GET', 'releases?per_page=100').find((r) => r.tag_name === tag)
    const info = validate(
      existing ??
        api(
          'POST',
          'releases',
          '-f',
          'tag_name=' + tag,
          '-f',
          'target_commitish=' + sha,
          '-f',
          'name=Building Beezers · ' + run,
          '-F',
          'draft=true',
          '-f',
          'body=Build in progress. Do not install until verification completes.',
        ),
    )
    appendFileSync(process.env.GITHUB_OUTPUT, 'draft=' + info.id + '\n')
    break
  }
  case 'put': {
    const pinned = await upload(filesFor(target))
    appendFileSync(process.env.GITHUB_OUTPUT, target + '=' + JSON.stringify(pinned) + '\n')
    break
  }
  case 'get': {
    if (target === 'installers') {
      await download(['Beezers-Server.zip', ...Object.values(installers).flat()], folder)
    } else if (target === 'android' || target === 'shaders') {
      const dir = target === 'android' ? android : shaders
      const file = target + '.tar.gz'
      await download([file], 'artifacts/transfer')
      mkdirSync(dir, { recursive: true })
      execFileSync('tar', ['-xzf', 'artifacts/transfer/' + file, '-C', dir])
    } else throw Error('Unknown transfer.')
    break
  }
  case 'finish': {
    if (!candidate) throw Error('Expected a private candidate.')
    const info = release()
    for (const file of Object.values(installers).flat()) await verify(info, join(folder, file))
    await verify(info, 'artifacts/releases/Beezers-Server.zip')
    await upload([
      'artifacts/releases/manifest.json',
      'artifacts/releases/SHA256SUMS',
      'artifacts/Beezers-Downloads.tar.gz',
    ])
    // A title-only edit can replace an unpublished tag with an "untagged-"
    // reference, breaking subsequent downloads by run ID.
    validate(
      api(
        'PATCH',
        'releases/' + draft,
        '-f',
        'tag_name=' + tag,
        '-F',
        'draft=true',
        '-f',
        'name=Beezers installer check · ' + run,
        '-f',
        'body=Verified desktop installers and matching server' +
          (process.env.BEEZERS_TARGETS === 'desktop' ? '' : ' plus unsigned phone builds') +
          ' for this private repository. The desktop update manifest is signed. OS installer certificates are not configured.',
      ),
    )
    break
  }
  case 'clear': {
    if (candidate) throw Error('A persistent candidate must not be deleted.')
    const info = release()
    api('DELETE', 'releases/' + info.id)
    break
  }
  default:
    throw Error('Unknown transfer operation.')
}
