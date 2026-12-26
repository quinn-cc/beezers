import { tr } from '../i18n.js'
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
import { download, installed, installedHashes, modSize, readBank, uninstall } from '../mod-bank.js'
import { ModArt, ModGallery, ModNotes, ModSettings } from './mod-art.js'
import {
  desktopApp,
  practiceSite,
  publicArena,
  publicHost,
  supportsMods,
  downloadPage,
} from '../transport.js'
import { matches, modFields, searchIndex } from '../directory-search.js'
import { DirectoryBrowser, DirectoryScreen, SettingsDetails } from './directory.js'
import { MapArt } from './quick.js'
import './mods.css'

const failure = (e: unknown) => (e instanceof Error ? e.message : tr('Could not open the mod bank.'))
export function useMods(required?: ModRef[], directory = false) {
  const [items, set] = useState<ModRef[]>([])
  const [revision, refresh] = useState(0)
  const [saved, replace] = useState(new Set<string>())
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
    replace(new Set())
    async function load() {
      const refs = required
        ? bankSchema.max(MAX_ROOM_MODS).parse(required)
        : await readBank(signal, directory)
      const local = await installedHashes(refs, signal)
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
  }, [key, directory, revision])
  async function acquire(refs: ModRef[], downloadMissing = true) {
    if (busy || !supportsMods()) return
    const ctrl = new AbortController()
    job.current = ctrl
    pending(true)
    warn('')
    const next = new Set(saved)
    const records = new Map<string, ModRecord>()
    try {
      // Check all local copies first. Never silently download a replacement
      // when an installed file has disappeared or failed verification.
      for (const info of refs) {
        if (!next.has(info.sha256)) continue
        const record = await installed(info, ctrl.signal)
        if (ctrl.signal.aborted) return
        if (!record) {
          next.delete(info.sha256)
          replace(new Set(next))
          throw Error(info.name + tr(' is missing or damaged. Download it again.'))
        }
        records.set(info.sha256, record)
      }
      for (const info of refs) {
        if (records.has(info.sha256)) continue
        if (!downloadMissing) throw Error(info.name + tr(' needs to be downloaded.'))
        const record = await download(info, ctrl.signal, directory)
        if (ctrl.signal.aborted) return
        next.add(info.sha256)
        replace(new Set(next))
        records.set(info.sha256, record)
      }
      return records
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
      const next = new Set(saved)
      next.delete(ref.sha256)
      replace(next)
      warn('')
    } catch (e) {
      warn(failure(e))
    } finally {
      pending(false)
    }
  }
  return { items, saved, busy, error, acquire, remove, cancel, reload: () => refresh((n) => n + 1) }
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
          ? tr('Local draft')
          : ready
            ? tr('Installed')
            : supportsMods()
              ? tr('Download required')
              : tr('App required')}
      </small>
    </div>
  )
}

export function PrivateMods({
  picked,
  initial,
  started,
  change,
}: {
  initial?: string
  started: () => void
  picked: ModRecord[]
  change: (mods: ModRecord[]) => void
}) {
  const library = useMods()
  const [issue, warn] = useState('')
  const opening = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!initial || library.busy || opening.current === initial) return
    // acquire changes busy twice before started clears the host's selection.
    opening.current = initial
    const info = library.items.find((item) => item.sha256 === initial)
    if (!info || !library.saved.has(initial)) {
      if (!library.error) warn(tr('This release is no longer installed or available. Refresh the Mod Bank.'))
      started()
    } else if (picked.some((m) => m.info.sha256 === initial)) started()
    else void toggle(info, false).finally(started)
  }, [initial, library.busy])
  async function toggle(info: ModRef, downloadMissing = true) {
    warn('')
    const selected = picked.find((v) => v.info.sha256 === info.sha256)
    if (!selected && picked.length >= MAX_ROOM_MODS) {
      warn(tr('Choose up to ') + MAX_ROOM_MODS + ' mods.')
      return
    }
    const item = selected ?? (await library.acquire([info], downloadMissing))?.get(info.sha256)
    if (!item) return
    const next = selected ? picked.filter((r) => r !== selected) : [...picked, item]
    try {
      change(next)
      warn('')
    } catch (e) {
      warn(failure(e))
    }
  }
  if (!library.items.length && !library.error && !issue) return null
  return (
    <details class="select-mods" open={!!issue || !!library.error}>
      <summary>
        {tr('Server mods')}{' '}
        <span>{picked.length ? picked.map((m) => m.info.name).join(', ') : tr('None')}</span>
      </summary>
      <div class="stack tight">
        <p class="small">
          {tr('Choose mods before selecting a world. Everyone joining needs the same versions.')}
        </p>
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
                {active
                  ? tr('Remove')
                  : library.saved.has(info.sha256)
                    ? tr('Enable')
                    : tr('Download & enable')}
              </button>
            </div>
          )
        })}
        {(issue || library.error) && (
          <p class="error-text" role="alert">
            {issue || library.error}
          </p>
        )}
        {!library.items.length && library.error && (
          <button type="button" class="secondary compact" onClick={library.reload}>
            {tr('Retry')}
          </button>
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
      description: 'A gold-trimmed ridge where a jump leaves a decoy.',
      settings: [{ id: 'life', label: 'Decoy lifetime', unit: 's', min: 1, max: 6, default: 3 }],
      triggers: [{ on: 'jump', effect: 'decoy', duration: 'life', cooldown: 4 }],
      variants: [
        {
          from: catalog.defaults.map,
          id: 'skyline-ridge',
          name: 'Skyline Ridge',
          description: 'Leap across the ridges to leave false trails.',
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
        throw Error(tr('The installed mod must fit in 3 MiB.'))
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
      setStatus(tr('Draft saved on this device.'))
    } catch {
      setStatus(tr('Could not save here. Export your JSON to keep it.'))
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
        <h3>{tr('Blueprint editor')}</h3>
        <button data-ui-sound="drop" class="link" onClick={close}>
          <X />
          {tr('Close')}
        </button>
      </div>
      <p class="small">
        {tr(
          'Edit the sample or paste a blueprint. Give each setting a label and default, then use its ID in a trigger. Drafts stay on this device.',
        )}
      </p>
      <div class="studio-grid">
        <textarea
          spellcheck={false}
          aria-label={tr('Mod blueprint')}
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
                <Check /> {tr('Valid pack')}
              </span>
              {test.map && <MapArt map={test.map} catalog={test.catalog!} />}
              <ModLabel info={test.mod.info} />
              <ModSettings info={test.mod.info} />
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
          {tr('Save draft')}
        </button>
        <button class="primary compact" disabled={!test.mod} onClick={write}>
          <FileJson />
          {tr('Export JSON')}
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      <p class="small">
        {tr('To publish on your own server, put the exported file in')} <code>content/mods/</code>
        {tr(', run')} <code>npm run validate</code> {tr('and restart the host. To share it with everyone,')}{' '}
        <a
          class="link"
          href={(practiceSite() ? publicArena : '') + '/community/#mods/submit'}
          target="_blank"
          rel="noopener noreferrer"
        >
          {tr('submit it for review')}
        </a>
        .
      </p>
    </section>
  )
}
export function DownloadGame() {
  return (
    <a class="primary compact get-beezers" href={downloadPage} rel="noopener noreferrer" target="_blank">
      <Download />
      {tr('Download Beezers')}
    </a>
  )
}

export function ModBank({
  catalog,
  close,
  createWorld,
  openCreator,
}: {
  catalog: Catalog
  close: () => void
  createWorld: (hash: string) => void
  openCreator?: () => void
}) {
  const { items, saved, busy, error, acquire, remove, reload } = useMods(undefined, true)
  const [writing, show] = useState(
    () => !supportsMods() && new URLSearchParams(location.search).get('mods') === 'editor',
  )
  const [selected, choose] = useState(() => new URLSearchParams(location.search).get('mods') ?? '')
  const origin = desktopApp() || practiceSite() ? '' : publicArena
  const [search, filter] = useState('')
  const web = !supportsMods()
  const [category, select] = useState('all')
  const categories = [
    ['all', PackageOpen, tr('Mods')],
    ['installed', Check, tr('Downloaded')],
  ] as const
  const index = useMemo(() => searchIndex(items, modFields), [items])
  const visible = matches(index, search).filter((item) => category === 'all' || saved.has(item.sha256))
  const info = visible.find((m) => m.sha256 === selected || m.id === selected)
  const ready = info && saved.has(info.sha256)
  return (
    <DirectoryScreen
      title={tr('Mod Bank')}
      extra="mod-bank"
      split={!writing}
      close={close}
      actions={
        !writing &&
        openCreator && (
          <button class="secondary compact" onClick={openCreator}>
            <Pencil />
            {tr('Submit a mod')}
          </button>
        )
      }
      sidebar={
        !writing && (
          <nav class="directory-sidebar server-tabs" aria-label={tr('Mod filters')}>
            {categories.map(([id, Icon, name]) => (
              <button
                key={id}
                class={category === id ? 'chosen' : ''}
                aria-pressed={category === id}
                onClick={() => select(id)}
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
        )
      }
    >
      {writing ? (
        <Studio catalog={catalog} close={() => show(false)} />
      ) : web && category === 'installed' ? (
        <section class="device-mods">
          <div class="device-screen" aria-hidden="true">
            <img src="/crest.svg" alt="" />
            <span>
              <Download />
            </span>
          </div>
          <h2>{tr('Download mods in the Beezers client')}</h2>
          <p>
            {tr(
              'Mods are saved on the computer where you install them. Open Beezers on that computer to see your downloads.',
            )}
          </p>
          <DownloadGame />
        </section>
      ) : (
        <DirectoryBrowser
          source={category === 'installed' ? tr('Downloaded') : 'Published mods · beezers.io'}
          label="mods"
          placeholder={tr('Name, author, version or feature')}
          query={search}
          change={filter}
          refresh={reload}
          count={visible.length}
          checking={busy}
          icon={PackageOpen}
          hint={tr('Explore screenshots, creator notes and world settings.')}
          selected={info?.sha256}
          detail={
            info && (
              <article class="mod-detail" aria-label={info.name + ' details'} key={info.sha256}>
                <div class="directory-body">
                  <header class="room-title">
                    <h3>{info.name}</h3>
                    <p class="mod-description">{info.description}</p>
                  </header>
                  <ModGallery hero origin={origin} info={info} />
                  <div class="directory-credit">
                    <span>
                      {tr('By')} <strong>{info.author}</strong>
                    </span>
                    <span>
                      v{info.version} · {modSize(info.bytes)}
                    </span>
                  </div>
                  {!!info.settings?.length && (
                    <SettingsDetails title={tr('Mod settings')}>
                      {info.settings.map((setting) => (
                        <div key={setting.id}>
                          <dt>{setting.label}</dt>
                          <dd>
                            {JSON.stringify(setting.default)}
                            {'min' in setting && (
                              <small>
                                {setting.min}–{setting.max}
                              </small>
                            )}
                          </dd>
                        </div>
                      ))}
                    </SettingsDetails>
                  )}
                  {info.notes && <ModNotes origin={origin} info={info} />}
                  {!web && (
                    <p class="small">
                      {ready
                        ? tr('Installed. Create a private world to customize this mod and invite friends.')
                        : tr(
                            'Downloading adds the mod to this device. Only worlds that enable it will use it.',
                          )}
                    </p>
                  )}
                  <details class="mod-file">
                    <summary>{tr('File details')}</summary>
                    <code>
                      API {info.api} · SHA-256 {info.sha256}
                    </code>
                  </details>
                </div>
                {web ? (
                  <div class="directory-controls">
                    <DownloadGame />
                  </div>
                ) : (
                  <div class="directory-controls">
                    {ready && (
                      <button
                        class="primary compact"
                        disabled={busy}
                        onClick={() => createWorld(info.sha256)}
                      >
                        {publicHost() ? tr('Create world') : tr('Create world on Beezers.io')}
                      </button>
                    )}
                    <button
                      class={(ready ? 'secondary' : 'primary') + ' compact'}
                      disabled={busy}
                      onClick={() => void (ready ? remove(info) : acquire([info]))}
                    >
                      {ready ? (
                        <>
                          <Trash2 />
                          {tr('Uninstall')}
                        </>
                      ) : (
                        <>
                          <Download />
                          {tr('Download')}
                        </>
                      )}
                    </button>
                  </div>
                )}
              </article>
            )
          }
          footer={
            web ? (
              <a
                class="link creator-link"
                href={(practiceSite() ? publicArena : '') + '/community/#mods/submit'}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Pencil />
                {tr('Submit a mod for review')}
              </a>
            ) : (
              !openCreator && <p class="small">{tr('Submit a mod for review at beezers.io/mods.')}</p>
            )
          }
        >
          {error && (
            <p class="error-text" role="alert">
              {error}
            </p>
          )}
          {!items.length && busy ? (
            <div class="loader" />
          ) : !visible.length ? (
            <p class="directory-empty">
              {search.trim()
                ? tr('No matching mods')
                : error
                  ? tr('Mod Bank unavailable')
                  : category === 'installed'
                    ? tr('No downloaded mods')
                    : tr('No mods published yet')}
            </p>
          ) : (
            visible.map((entry) => (
              <button
                class="directory-row mod-entry"
                aria-label={entry.name}
                aria-description={entry.author + ' · v' + entry.version}
                aria-controls="directory-detail"
                aria-pressed={entry === info}
                key={entry.sha256}
                onClick={() => choose(entry.sha256)}
              >
                <ModArt origin={origin} info={entry} />
                <span class="directory-name">
                  <b>{entry.name}</b>
                  <small>{entry.author}</small>
                </span>
                <span class="directory-count">
                  {saved.has(entry.sha256) && <Check aria-label={tr('Installed')} />}v{entry.version}
                </span>
              </button>
            ))
          )}
        </DirectoryBrowser>
      )}
    </DirectoryScreen>
  )
}
