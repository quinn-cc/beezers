import { readFileSync, writeFileSync } from 'node:fs'
import { commandsSchema } from '../src/server/commands/pack.js'
import { syntax } from '../src/shared/commands.js'
const commands = commandsSchema.parse(JSON.parse(readFileSync('content/commands.json', 'utf8')))
const file = 'docs/COMMANDS.md',
  marker = '## Stock command index'
const previous = readFileSync(file, 'utf8')
const begin = previous.indexOf(marker)
if (begin < 0) throw Error('Missing command index marker')
const rows = [
  previous.slice(0, begin) + marker,
  '',
  'These ' +
    commands.length +
    ' definitions come from the bundled pack. Regenerate the index with `npm run commands:docs` after editing the definitions.',
]
for (const category of new Set(commands.map((d) => d.category))) {
  rows.push('', '### ' + category, '', '| Command | Access | Purpose |', '| --- | --- | --- |')
  for (const d of commands.filter((d) => d.category === category)) {
    const label = '`' + syntax(d) + '`'
    rows.push(
      '| ' +
        label.replaceAll('|', '\\|') +
        ' | ' +
        (d.scope === 'local' ? 'local' : d.level) +
        ' | ' +
        d.summary.replaceAll('|', '\\|') +
        ' |',
    )
  }
}
writeFileSync(file, rows.join('\n') + '\n')
