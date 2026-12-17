import { samples, cueIds, type Cue } from '../shared/samples.js'

const stems = new Map<string, Cue>(cueIds.map((id) => [samples[id], id]))
export function matchClips<T extends { name: string }>(files: Iterable<T>) {
  const matches = new Map<Cue, T>()
  for (const file of files) {
    const m = /^([a-z0-9_]+)\.wav$/i.exec(file.name)
    const key = m && stems.get(m[1].toLowerCase())
    if (key && !matches.has(key)) matches.set(key, file)
  }
  return matches
}
interface StoredClip {
  cue: Cue
  data: File
}
type Clip = { buffer: AudioBuffer; name: string; saved: boolean }

function transaction<T>(
  name: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  initial: StoredClip[] = [],
) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('clips', { keyPath: 'cue' })
      // Seed only a brand-new store, atomically. A later reset must never
      // restore a clip from a previous installation.
      for (const clip of initial) store.put(clip)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Audio storage is unavailable.'))
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('clips', mode)
      const op = fn(tx.objectStore('clips'))
      tx.oncomplete = () => {
        db.close()
        resolve(op.result)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

let library: Promise<string> | undefined
async function clipLibrary() {
  const current = 'beezers-audio'
  const previous = 'skytreads-audio'
  try {
    // Older browsers cannot enumerate databases. Keep using their existing
    // library in place rather than losing access to custom sounds.
    const names = await indexedDB.databases()
    if (names.some((d) => d.name === current) || !names.some((d) => d.name === previous)) return current
    const clips = await transaction<StoredClip[]>(previous, 'readonly', (s) => s.getAll())
    await transaction(current, 'readonly', (s) => s.count(), clips)
    return current
  } catch {
    return previous
  }
}

async function database<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  const name = await (library ??= clipLibrary())
  return transaction(name, mode, fn)
}

// Browsers can disable persistent storage independently of Web Audio.
// A successful decode is enough for use throughout the open tab.
export class Clips {
  private clips = new Map<Cue, Clip>()
  private bank = new Map<Cue, Clip>()
  private context?: AudioContext
  get installed() {
    return this.bank.size
  }
  get available() {
    return this.bank.size > 0 || this.clips.size > 0
  }
  scanning = false
  override(cue: Cue) {
    return this.clips.get(cue)
  }
  private async scan(menuReady: () => void) {
    const local =
      ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
      !document.querySelector('meta[name="beezers-preview"],meta[name="beezers-phone"]')
    const request = async (url: string, privateFile: boolean) => {
      for (let attempt = 0; ; attempt++) {
        const cancel = new AbortController()
        const timer = setTimeout(() => cancel.abort(), 5000)
        try {
          const response = await fetch(url, {
            ...(privateFile ? { headers: { 'X-Beezers': 'audio' }, cache: 'no-store' as const } : {}),
            mode: 'same-origin',
            redirect: 'error',
            signal: cancel.signal,
          })
          if (response.ok || response.status < 500 || attempt) return response
        } catch (error) {
          if (attempt) throw error
        } finally {
          clearTimeout(timer)
        }
        await new Promise((resolve) => setTimeout(resolve, 180))
      }
    }
    // A local installation can override individual stock cues. Public games
    // never consult the host's private library or forward local request headers.
    const overrides = new Set<Cue>()
    if (local) {
      try {
        const index = await request('/api/sounds', true)
        const names: unknown = index.ok ? await index.json() : []
        if (Array.isArray(names)) for (const cue of cueIds) if (names.includes(cue)) overrides.add(cue)
      } catch {
        /* Static builds work without a local game API. */
      }
    }
    // The first interaction can be the very click that unlocks audio.
    // Decode its feedback alongside the first shot and jump.
    const priority: Cue[] = ['pickup', 'drop']
    const queue = [...priority, ...cueIds.filter((cue) => !priority.includes(cue))]
    let pending = priority.length
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const cue = queue.shift()!
          const name = samples[cue] + '.wav'
          const bundled = '/sounds/' + name
          for (const url of overrides.has(cue) ? ['/api/sounds/' + cue, bundled] : [bundled]) {
            try {
              const response = await request(url, url !== bundled)
              if (!response.ok) continue
              const buffer = await this.decode(await response.blob())
              this.bank.set(cue, { name, buffer, saved: false })
              break
            } catch {
              /* A bad override must not mute the built-in cue. */
            }
          }
          if (priority.includes(cue) && --pending === 0) menuReady()
        }
      }),
    )
  }
  loaded: Promise<void> = Promise.resolve()
  menuLoaded: Promise<void> = Promise.resolve()
  load(ctx: AudioContext) {
    this.context = ctx
    return this.refresh(true)
  }
  refresh(first = false) {
    if (this.scanning || !this.context) return this.loaded
    this.scanning = true
    const restore = first ? this.restore() : Promise.resolve()
    let ready!: () => void
    this.menuLoaded = new Promise<void>((resolve) => (ready = resolve)).then(() => restore)
    this.loaded = Promise.all([restore, this.scan(ready)])
      .then(() => {})
      .finally(() => {
        ready()
        this.scanning = false
      })
    return this.loaded
  }
  private async restore() {
    try {
      const all = await database<StoredClip[]>('readonly', (s) => s.getAll())
      for (const { cue, data } of all) {
        if (!Object.hasOwn(samples, cue) || !data || !data.name.toLowerCase().endsWith('.wav')) continue
        try {
          this.clips.set(cue, { name: data.name, buffer: await this.decode(data), saved: true })
        } catch {
          /* Skip unavailable codecs individually. */
        }
      }
    } catch {
      /* Local storage disabled. */
    }
  }
  private async decode(file: Blob) {
    if (!this.context) throw Error('Audio is unavailable in this browser.')
    if (file.size > 4 * 1024 * 1024) throw Error('Use a clip smaller than 4 MB.')
    let audio: AudioBuffer
    try {
      audio = await this.context.decodeAudioData(await file.arrayBuffer())
    } catch {
      throw Error('Unable to read this clip. Choose a WAV file.')
    }
    if (!audio.length || audio.duration > 6) throw Error('Choose a clip up to six seconds long.')
    if (audio.numberOfChannels > 2) throw Error('Choose a mono or stereo clip.')
    return audio
  }
  get(key: Cue) {
    return this.clips.get(key) ?? this.bank.get(key)
  }
  async set(cue: Cue, file: File) {
    await this.loaded
    if (!file.name.toLowerCase().endsWith('.wav')) throw Error('Choose a WAV file.')
    const clip = { name: file.name, buffer: await this.decode(file), saved: true }
    try {
      await database('readwrite', (s) => s.put({ cue, data: file }))
    } catch {
      clip.saved = false
    }
    this.clips.set(cue, clip)
  }
  async remove(cue: Cue) {
    await this.loaded
    try {
      await database('readwrite', (s) => s.delete(cue))
    } catch {
      if (this.override(cue)?.saved) throw Error('Could not reset the stored clip.')
    }
    this.clips.delete(cue)
  }
}
