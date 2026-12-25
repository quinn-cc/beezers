import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionLife } from '../../src/shared/community.js'

interface Entry {
  getPassword(signal: AbortSignal): Promise<string | null>
  setPassword(value: string, signal: AbortSignal): Promise<void>
  deleteCredential(signal: AbortSignal): Promise<boolean>
}
export const sessionToken = /^[\w-]{43}$/
const timeout = () => AbortSignal.timeout(5000)

// The file is an opaque reference to an OS credential. Never put the
// credential itself in a profile, a menu message or a fallback file.
export class SavedSession {
  private readonly file: string
  private id?: string
  private writes = Promise.resolve()
  temporary = false
  constructor(
    private directory: string,
    private entry: (id: string) => Entry,
  ) {
    this.file = join(directory, 'session.json')
  }
  private async reference() {
    const { id, expires } = JSON.parse(await readFile(this.file, 'utf8'))
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || !Number.isSafeInteger(expires)) return
    return { id, expires } as { id: string; expires: number }
  }
  async restore() {
    try {
      const saved = await this.reference()
      if (!saved) return
      this.id = saved.id
      if (saved.expires > Date.now()) {
        const token = await this.entry(saved.id).getPassword(timeout())
        if (token && sessionToken.test(token)) return token
      }
      await this.remove()
    } catch {
      // A missing file or a locked keyring must not prevent guest play.
    }
  }
  private async remove() {
    const id = this.id
    if (!id) return
    this.id = undefined
    // Another instance may already have signed in on this profile.
    if ((await this.reference().catch(() => undefined))?.id === id) await unlink(this.file)
    await this.entry(id).deleteCredential(timeout())
  }
  save(token?: string) {
    this.writes = this.writes.then(async () => {
      this.temporary = false
      await this.remove().catch(() => {})
      if (!token || !sessionToken.test(token)) return
      const id = randomUUID()
      const temp = this.file + '.' + id
      try {
        const expires = Date.now() + sessionLife
        await mkdir(this.directory, { recursive: true, mode: 0o700 })
        await this.entry(id).setPassword(token, timeout())
        await writeFile(temp, JSON.stringify({ id, expires }), { mode: 0o600, flag: 'wx' })
        await rename(temp, this.file)
        this.id = id
      } catch {
        this.temporary = true
        await unlink(temp).catch(() => {})
        try {
          await this.entry(id).deleteCredential(timeout())
        } catch {
          // The vault may be unavailable. Keep this sign-in in memory.
        }
      }
    })
    return this.writes
  }
}
