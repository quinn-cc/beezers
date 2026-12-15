import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Use the published examples as the fixtures so that the guide stays runnable.
export function expansion() {
  const guide = readFileSync('docs/BLUEPRINTS.md', 'utf8')
  const root = mkdtempSync(join(tmpdir(), 'skytreads-guide-'))
  const close = () => rmSync(root, { recursive: true, force: true })
  try {
    cpSync('content', root, { recursive: true })
    const snippets = Array.from(
      guide.matchAll(
        /Save as `((?:palettes|teams|models|flags|maps)\/[a-z-]+\.json)`\.[\s\S]*?```json\s+([\s\S]+?)```/g,
      ),
    )
    assert.equal(snippets.length, 5, 'Each guide example needs a location and a JSON object')
    for (const [, path, raw] of snippets) {
      const data = JSON.parse(raw)
      assert.ok(path.endsWith('/' + data.id + '.json'))
      const edit = path === 'flags/high-speed.json'
      writeFileSync(join(root, path), raw, { flag: edit ? 'w' : 'wx' })
    }
    return { root, close }
  } catch (err) {
    close()
    throw err
  }
}
