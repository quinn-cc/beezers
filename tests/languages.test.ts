import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { browserLanguages, resolveLanguage, languages } from '../src/client/languages.js'
import { setLanguage, language, quantity, tr } from '../src/client/i18n.js'
import { defaultPrefs, validatePrefs } from '../src/client/profile.js'
import { actions, headings } from '../src/client/bindings.js'
import { modeInfo } from '../src/shared/types.js'
import { flagControls } from '../src/shared/flag-settings.js'
import es from '../src/client/locales/es.js'
import fr from '../src/client/locales/fr.js'
import { catalog } from './fixture.js'
import { reportLine, consoleParts } from '../src/client/console-text.js'

// Catch missed literals even when the same label is absent from every pack.
// Parsing TSX also handles escaped apostrophes, multiline calls and ternaries.
function interfaceLabels() {
  const labels = new Set<string>()
  function collect(source?: ts.Expression) {
    if (!source) return
    if (ts.isStringLiteralLike(source)) labels.add(source.text)
    else if (ts.isConditionalExpression(source)) {
      collect(source.whenTrue)
      collect(source.whenFalse)
    }
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'tr') collect(node.arguments[0])
      if (node.expression.text === 'quantity') {
        collect(node.arguments[1])
        collect(node.arguments[2])
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const root of ['src/client', 'native/src']) {
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file)) continue
      const path = join(root, file)
      const code = readFileSync(path, 'utf8')
      if (/\b(?:tr|quantity)\s*\(/.test(code)) visit(ts.createSourceFile(path, code, ts.ScriptTarget.Latest))
    }
  }
  return labels
}

test('auto uses browser and SDL preferences in order, including regional and POSIX forms', () => {
  assert.deepEqual(browserLanguages({ language: 'es-AR' }), ['es-AR'])
  assert.deepEqual(browserLanguages({ languages: [], language: 'fr' }), ['fr'])
  assert.equal(resolveLanguage('auto', ['de', 'fr_CA.UTF-8', 'es']), 'fr')
  assert.equal(resolveLanguage('auto', ['ES-mx', 'fr']), 'es')
  assert.equal(resolveLanguage('auto', ['en-US', 'es-MX']), 'en')
  assert.equal(resolveLanguage('auto', ['es!', 'fr/../en', 'C', 'constructor', 'zz']), 'en')
  assert.equal(resolveLanguage('auto'), 'en')
  assert.equal(resolveLanguage('fr', ['es-MX']), 'fr')
  assert.equal(resolveLanguage('en', ['fr']), 'en')
})

test('profiles persist a choice independently of detected language and keep existing settings', () => {
  assert.equal(defaultPrefs(catalog).language, 'auto')
  assert.equal(validatePrefs(catalog, { name: 'Clear', language: 'de' }).language, 'auto')
  for (const choice of ['auto', ...languages]) {
    const p = validatePrefs(catalog, { name: 'Clear', language: choice })
    assert.equal(p.language, choice)
    assert.equal(p.name, 'Clear')
  }
})

test('English fallback, one-pass interpolation, locale plurals and fast switches', async () => {
  try {
    await setLanguage('auto', ['es-ES'])
    assert.equal(tr('Settings'), 'Ajustes')
    assert.equal(tr('constructor'), 'constructor')
    assert.equal(tr('A mod-specific description'), 'A mod-specific description')
    assert.equal(tr('{name} wins!', { name: '{name} <Alex> $&' }), '¡Gana {name} <Alex> $&!')
    assert.equal(quantity(0, '{count} hit', '{count} hits'), '0 impactos')
    await setLanguage('fr')
    assert.equal(quantity(0, '{count} hit', '{count} hits'), '0 impact')
    assert.equal(quantity(2, '{count} hit', '{count} hits'), '2 impacts')
    await Promise.all([setLanguage('es'), setLanguage('fr'), setLanguage('en')])
    assert.equal(language, 'en')
    assert.equal(tr('Settings'), 'Settings')
    await Promise.all([setLanguage('es'), setLanguage('en')])
    assert.equal(language, 'en')
  } finally {
    await setLanguage('en')
  }
})

test('language packs cover stock controls, flags, maps and modes and match all named placeholders', () => {
  const packs: Record<string, Record<string, string>> = { es, fr }
  const labels = [
    ...interfaceLabels(),
    ...Object.values(actions).map(([name]) => name),
    ...Object.values(headings),
    ...Object.values(modeInfo).flatMap((m) => [m.name, m.description]),
    ...Object.values(catalog.maps).map((m) => m.description),
    ...Object.values(catalog.flags).flatMap((f) => [
      f.name,
      f.description,
      ...flagControls(f).map((control) => control.label),
      f.use?.description,
      f.use?.kind === 'door' ? f.use.activeDescription : undefined,
    ]),
  ]
  const fields = (s: string) => s.match(/\{\w+\}/g)?.sort() ?? []
  for (const code of languages) {
    if (code === 'en') continue
    const pack = packs[code]
    assert.deepEqual(Object.keys(pack).sort(), Object.keys(es).sort())
    const missing = labels.filter((text) => text && !Object.hasOwn(pack, text))
    assert.deepEqual([...new Set(missing)], [], code)
    for (const [source, translated] of Object.entries(pack)) {
      assert.ok(translated.trim(), source)
      assert.deepEqual(fields(translated), fields(source), code + ' ' + source)
    }
  }
})

test('translations leave names, preformatted lines and color spans intact', async () => {
  try {
    await setLanguage('fr')
    const from = { name: 'Settings', team: 'red' },
      to = { name: 'Flag', team: 'blue' }
    const line = reportLine({
      text: 'Settings got shot by Flag',
      team: from.team,
      nameLength: from.name.length,
      by: { team: to.team, nameLength: to.name.length },
    })
    assert.deepEqual(consoleParts(line), [from, ' a été touché par ', to])
    assert.equal(
      reportLine({ text: 'Settings grabbed Guided Missile flag', team: 'red', nameLength: 8 }).text,
      'Settings a pris le drapeau Missile guidé',
    )
    assert.equal(reportLine({ text: 'Settings', team: 'red' }).text, 'Settings')
  } finally {
    await setLanguage('en')
  }
})
