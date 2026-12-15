import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Check, Download, FileJson, PackageOpen, Pencil, Trash2, X } from 'lucide-preact'
import type { Catalog } from '../../shared/content.js'
import {
  applyMods,
  bankSchema,
  compileMod,
  MAX_MOD_BYTES,
  MAX_ROOM_MODS,
  type ModRef,
  type ModRecord,
} from '../../shared/mods.js'
import { download, installed, modSize, readBank, uninstall } from '../mod-bank.js'
import { supportsMods, downloadPage } from '../transport.js'
import { MapArt } from './quick.js'
import './mods.css'

const failure = (e: unknown) => (e instanceof Error ? e.message : 'Could not open the mod bank.')
export function useMods(required?: ModRef[]) {
  const [items, set] = useState<ModRef[]>([])
  const [saved, replace] = useState(new Map<string, ModRecord>())
  const [busy, pending] = useState(true)
  const [error, warn] = useState('')
  const job = useRef<AbortController | null>(null)
  const key = required === undefined ? 'bank' : required.map((m) => m.sha256).join(',')
  useEffect(() => {
    const controller = new AbortController()
    job.current = controller
    const { signal } = controller
    pending(true)
    warn('')
    set([])
    replace(new Map())
    async function load() {
      const refs = required ? bankSchema.max(MAX_ROOM_MODS).parse(required) : await readBank(signal)
      const local = new Map<string, ModRecord>()
      // Only look in the device cache. A room preview never initiates a pack download.
      await Promise.all(
        refs.map(async (ref) => {
          const record = await installed(ref)
          if (record) local.set(ref.sha256, record)
        }),
      )
      if (!signal.aborted) {
        set(refs)
        replace(local)
      }
    }
    void load()
      .catch((e) => {
        if (!signal.aborted) warn(failure(e))
      })
      .finally(() => {
        if (!signal.aborted) pending(false)
      })
    return () => {
      controller.abort()
      job.current?.abort()
    }
  }, [key])
  async function acquire(refs: ModRef[]) {
    if (busy || !supportsMods()) return
    const ctrl = new AbortController()
    job.current = ctrl
    pending(true)
    warn('')
    const next = new Map(saved)
    try {
      for (const info of refs)
        if (!next.has(info.sha256)) {
          const record = await download(info, ctrl.signal)
          if (ctrl.signal.aborted) return
          next.set(info.sha256, record)
          replace(new Map(next))
        }
      return next
    } catch (e) {
      if (!ctrl.signal.aborted) warn(failure(e))
    } finally {
      if (!ctrl.signal.aborted) pending(false)
    }
  }
  function cancel() {
    job.current?.abort()
    pending(false)
    warn('')
  }
  async function remove(ref: ModRef) {
    if (busy || !supportsMods()) return
    pending(true)
    try {
      await uninstall(ref)
      const next = new Map(saved)
      next.delete(ref.sha256)
      replace(next)
      warn('')
    } catch (e) {
      warn(failure(e))
    } finally {
      pending(false)
    }
  }
  return { items, saved, busy, error, acquire, remove, cancel }
}
export function ModLabel({ info, ready }: { info: ModRef; ready?: boolean }) {
  return (
    <div class="mod-label">
      <b>
        {info.name} <small>v{info.version}</small>
      </b>
      <span>{info.description}</span>
      <small title={'SHA-256 ' + info.sha256}>
        {info.author} · {modSize(info.bytes)} ·{' '}
        {ready === undefined
          ? 'Local draft'
          : ready
            ? 'Installed'
            : supportsMods()
              ? 'Download required'
              : 'App required'}
      </small>
    </div>
  )
}

export function PrivateMods({
  catalog,
  picked,
  change,
}: {
  catalog: Catalog
  picked: ModRecord[]
  change: (mods: ModRecord[]) => void
}) {
  const library = useMods()
  const [issue, warn] = useState('')
  async function toggle(info: ModRef) {
    const selected = picked.find((v) => v.info.sha256 === info.sha256)
    if (!selected && picked.length >= MAX_ROOM_MODS) {
      warn('Choose up to ' + MAX_ROOM_MODS + ' mods.')
      return
    }
    const item =
      selected ?? library.saved.get(info.sha256) ?? (await library.acquire([info]))?.get(info.sha256)
    if (!item) return
    const next = selected ? picked.filter((r) => r !== selected) : [...picked, item]
    try {
      applyMods(
        catalog,
        next.map((m) => m.pack),
      )
      change(next)
      warn('')
    } catch (e) {
      warn(failure(e))
    }
  }
  if (!library.items.length && !library.error) return null
  return (
    <details class="select-mods">
      <summary>
        Server mods <span>{picked.length ? picked.map((m) => m.info.name).join(', ') : 'None'}</span>
      </summary>
      <div class="stack tight">
        <p class="small">Choose mods before selecting a world. Everyone joining needs the same versions.</p>
        {library.items.map((info) => {
          const active = picked.some((m) => m.info.sha256 === info.sha256)
          return (
            <div key={info.sha256} class="mod-entry">
              <ModLabel info={info} ready={library.saved.has(info.sha256)} />
              <button
                type="button"
                class="secondary compact"
                disabled={library.busy}
                aria-pressed={active}
                onClick={() => void toggle(info)}
              >
                {active ? 'Remove' : library.saved.has(info.sha256) ? 'Enable' : 'Download & enable'}
              </button>
            </div>
          )
        })}
        {(issue || library.error) && (
          <p class="error-text" role="alert">
            {issue || library.error}
          </p>
        )}
      </div>
    </details>
  )
}
const draftKey = 'beezers.blueprint.draft.v1'
function Studio({ catalog, close }: { catalog: Catalog; close: () => void }) {
  const seed = JSON.stringify(
    {
      api: 1,
      id: 'skyline',
      name: 'Skyline',
      author: 'Local creator',
      version: '1.0.0',
      description: 'A low-gravity variant with gold trim.',
      variants: [
        {
          from: catalog.defaults.map,
          id: 'skyline-ridge',
          name: 'Skyline Ridge',
          description: 'Use long jumps to cross the ridges.',
          gravity: 7,
          colors: { trim: '#ffd66e' },
        },
      ],
    },
    null,
    2,
  )
  const [source, edit] = useState(() => {
    try {
      return localStorage.getItem(draftKey) ?? seed
    } catch {
      return seed
    }
  })
  const [status, setStatus] = useState('')
  const test = useMemo(() => {
    try {
      if (new TextEncoder().encode(source).length > MAX_MOD_BYTES)
        throw Error('Blueprints must fit in 512 KB.')
      const mod = compileMod(JSON.parse(source))
      const c = applyMods(catalog, [mod.pack])
      const map = mod.pack.variants?.[0] ?? mod.pack.maps?.[0]
      return { mod, catalog: c, map: map && c.maps[map.id] }
    } catch (e) {
      return { error: failure(e) }
    }
  }, [catalog, source])
  function save() {
    try {
      localStorage.setItem(draftKey, source)
      setStatus('Draft saved on this device.')
    } catch {
      setStatus('Could not save here. Export your JSON to keep it.')
    }
  }
  function write() {
    if (!test.mod) return
    const blob = new Blob([source], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = test.mod.info.id + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <section class="stack studio">
      <div class="subhead">
        <h3>Blueprint editor</h3>
        <button class="link" onClick={close}>
          <X />
          Close
        </button>
      </div>
      <p class="small">
        Start with the sample or paste your own JSON. Change the world, gravity or colors to try a variation.
        Drafts stay on this device.
      </p>
      <div class="studio-grid">
        <textarea
          spellcheck={false}
          aria-label="Mod blueprint"
          value={source}
          onInput={(e) => {
            edit(e.currentTarget.value)
            setStatus('')
          }}
        />
        <div class="stack tight">
          {test.mod ? (
            <>
              <span class="mod-ready">
                <Check /> Valid pack
              </span>
              {test.map && <MapArt map={test.map} catalog={test.catalog!} />}
              <ModLabel info={test.mod.info} />
              <code>SHA-256 {test.mod.info.sha256}</code>
            </>
          ) : (
            <p class="error-text" role="alert">
              {test.error}
            </p>
          )}
        </div>
      </div>
      <div class="mod-actions">
        <button class="secondary compact" onClick={save}>
          Save draft
        </button>
        <button class="primary compact" disabled={!test.mod} onClick={write}>
          <FileJson />
          Export JSON
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      <p class="small">
        To publish on your own server, put the exported file in <code>content/mods/</code>, run{' '}
        <code>npm run validate</code> and restart the host. Public uploads are closed.
      </p>
    </section>
  )
}
export function DownloadGame() {
  return (
    <a class="primary compact get-beezers" href={downloadPage} rel="noopener noreferrer" target="_blank">
      <Download />
      Download Beezers
    </a>
  )
}

export function ModBank({ catalog }: { catalog: Catalog }) {
  const { items, saved, busy, error, acquire, remove } = useMods()
  const [writing, show] = useState(false)
  const web = !supportsMods()
  if (writing) return <Studio catalog={catalog} close={() => show(false)} />
  return (
    <div class="stack mod-bank">
      <div class="subhead">
        <h3>Mod bank</h3>
        {web && (
          <button class="secondary compact" onClick={() => show(true)}>
            <Pencil />
            Create mod
          </button>
        )}
      </div>
      {web ? (
        <div class="mod-app-note">
          <p>Browse mods here. Download Beezers to install them and play in modded worlds.</p>
          <DownloadGame />
        </div>
      ) : (
        <p class="small">
          These packs come from this server. You choose what to install. Mods only apply in rooms that require
          them.
        </p>
      )}
      {error ? (
        <p class="error-text" role="alert">
          {error}
        </p>
      ) : !items.length && busy ? (
        <div class="loader" />
      ) : !items.length ? (
        <div class="empty-state">
          <PackageOpen />
          No mods published yet.
        </div>
      ) : null}
      {items.map((info) => {
        const ready = saved.has(info.sha256)
        return (
          <section key={info.sha256} class="mod-entry">
            <PackageOpen class="mod-icon" />
            <div>
              <ModLabel info={info} ready={ready} />
              <details>
                <summary>File details</summary>
                <code>
                  API {info.api} · SHA-256 {info.sha256}
                </code>
              </details>
            </div>
            {!web && (
              <button
                class="secondary compact"
                disabled={busy}
                onClick={() => void (ready ? remove(info) : acquire([info]))}
              >
                {ready ? (
                  <>
                    <Trash2 />
                    Uninstall
                  </>
                ) : (
                  <>
                    <Download />
                    Download
                  </>
                )}
              </button>
            )}
          </section>
        )
      })}
      {!web && <p class="small">Open the mod bank in your browser to create and export a pack.</p>}
    </div>
  )
}
