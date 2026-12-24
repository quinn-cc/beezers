import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { loadCatalog, validateRules } from '../src/server/catalog.js'
import { commandsSchema } from '../src/server/commands/pack.js'
import { syntax } from '../src/shared/commands.js'
import { Match } from '../src/server/match.js'
import { expansion } from './expansion.js'
import { step } from './fixture.js'

test('the five JSON examples in the guide load as a pack and play together', (t) => {
  const { root, close } = expansion()
  t.after(close)
  const { catalog } = loadCatalog(root)
  const rules = validateRules(catalog, {
    ...catalog.defaults,
    teams: ['rays', 'owls'],
    map: 'sundial',
    randomSpawn: false,
    fill: 0,
  })
  const g = new Match(catalog, rules)
  const p = g.add('p', 'Guest', 'owls', 'glider')
  assert.equal(p.team, 'owls')
  assert.equal(catalog.teams[p.team].palette, 'dusk')
  g.frame.stage = 'play'
  g.frame.remaining = 60
  step(g, 55, p, { drive: 1 })
  assert.equal(p.flag, 'high-speed')
  assert.equal(catalog.flags['cloaked-bullet'].code, 'CB')
  step(g, 1, p, { drive: 1, fire: true })
  assert.ok(Math.abs(Math.hypot(p.vx, p.vz) - 30) < 0.001)
  assert.equal(g.frame.shots.length, 1)
})

test('the guide links, images and the complete power index point at current files', () => {
  const files = [
    'README.md',
    ...readdirSync('docs')
      .filter((f) => f.endsWith('.md'))
      .map((f) => 'docs/' + f),
  ]
  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    for (const [, href] of content.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      if (/^https?:|^#/.test(href)) continue
      const path = resolve(dirname(file), href.split('#')[0])
      assert.ok(existsSync(path), file + ' missing ' + href)
    }
  }
  const manual = readFileSync('docs/COMMANDS.md', 'utf8')
  for (const d of commandsSchema.parse(JSON.parse(readFileSync('content/commands.json', 'utf8')))) {
    assert.ok(
      manual.includes(
        '| `' + syntax(d).replaceAll('|', '\\|') + '` | ' + (d.scope === 'local' ? 'local' : d.level) + ' |',
      ),
      d.name + ' reference missing',
    )
  }
  const index = readFileSync('docs/POWERS.md', 'utf8')
  const { catalog } = loadCatalog('content')
  for (const f of Object.values(catalog.flags)) {
    assert.ok(index.includes('(' + ('../content/flags/' + f.id + '.json') + ')'), f.id)
    assert.ok(index.includes(f.description), f.id)
  }
})
