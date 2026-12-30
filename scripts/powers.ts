import { writeFileSync } from 'node:fs'
import { loadCatalog } from '../src/server/catalog.js'
import { activeGroups, flagGroup, flagGroups, flagLimits } from '../src/shared/flag-guide.js'
const { catalog } = loadCatalog()
const flags = Object.values(catalog.flags).sort((a, b) => a.name.localeCompare(b.name, 'en'))
const output = [
  '# Beezers power flags',
  '',
  'These ' +
    flags.length +
    ' power blueprints ship with the game. Select **Flag Guide** on the home screen, search for a code and press **Test drive** to try it. Press G to refill in practice. Identify shows names and codes on visible flags. Other drivers discover white flags on pickup. Most maps have one flag slot. [Apocalypse](APOCALYPSE.md#double-flags) lets you combine two different powers or carry one power with a team flag. Q or middle click drops your team flag first, then the newest droppable power. A flag with multiple limits ends as soon as one runs out. The shield icon counts hits left and the lightning bolt counts remaining uses.',
  '',
  'This index comes from the [content pack](../content/flags/). Regenerate it with `npm run powers` after editing the pack.',
]
function cell(value: string) {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ')
}
for (const id of activeGroups(flags)) {
  const label = id === 'sticky' ? 'Sticky flags' : flagGroups[id]
  const list = flags.filter((f) => flagGroup(f) === id)
  output.push(
    '',
    '## ' + label + ' · ' + list.length,
    '',
    '| Code | Flag | Duration | Effect |',
    '| --- | --- | --- | --- |',
  )
  for (const f of list)
    output.push(
      '| ' +
        f.code +
        ' | [' +
        cell(f.name) +
        '](../content/flags/' +
        f.id +
        '.json) | ' +
        flagLimits(f).join(' or ') +
        ' | ' +
        cell(f.description) +
        ' |',
    )
}
writeFileSync('docs/POWERS.md', output.join('\n') + '\n')
