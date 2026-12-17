import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultBindings } from '../src/client/bindings.js'
import { keysRevision, readPrefs } from '../src/client/profile.js'
import { catalog } from './fixture.js'

for (const version of [1, 2, 3]) {
  test('migrate legacy browser preferences v' + version + ' once and preserve the source', () => {
    const previous = 'skytreads.profile.v' + version
    const current = 'beezers.profile.v3'
    const bindings = defaultBindings()
    bindings.restart = ['KeyW', '']
    const original = JSON.stringify({ name: 'Tern', volume: 0.37, bindings, keysRevision })
    const values = new Map([[previous, original]])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }
    const prefs = readPrefs(catalog, storage)
    assert.equal(prefs.name, 'Tern')
    assert.equal(prefs.volume, 0.37)
    assert.equal(prefs.bindings.restart[0], version === 1 ? 'KeyU' : 'KeyW')
    assert.deepEqual(JSON.parse(values.get(current)!), { ...prefs, keysRevision })
    assert.equal(values.get(previous), original)
    values.set(current, JSON.stringify({ ...prefs, name: 'Gull' }))
    assert.equal(readPrefs(catalog, storage).name, 'Gull')
  })
}

test('disabled writes still load existing preferences and a new profile makes no migration write', () => {
  const blocked = {
    getItem: (key: string) => (key === 'skytreads.profile.v3' ? '{"name":"Gull"}' : null),
    setItem: () => {
      throw Error('Storage full')
    },
  }
  assert.equal(readPrefs(catalog, blocked).name, 'Gull')
  let writes = 0
  readPrefs(catalog, { getItem: () => null, setItem: () => writes++ })
  assert.equal(writes, 0)
})
