import { writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { modFiles, zipMod } from './mod-files.js'
import { compileSubmission } from '../src/server/community/mod-package.js'
import { loadCatalog } from '../src/server/catalog.js'

const [input, output] = process.argv.slice(2)
if (!input) throw Error('Use npm run mod:pack -- examples/afterglow [output.zip]')
const root = resolve(input)
const files = modFiles(root)
const archive = zipMod(files)
const { info } = compileSubmission(archive, true, 'Local creator', loadCatalog().catalog)
const out = resolve(output || basename(root) + '-' + info.version + '.beezers.zip')
writeFileSync(out, archive, { flag: 'wx' })
console.log(info.name, 'v' + info.version, '·', Object.keys(files).length, 'files ·', archive.length, 'bytes')
console.log(out)
