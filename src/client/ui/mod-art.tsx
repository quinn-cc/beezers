import { tr } from '../i18n.js'
import { ChevronLeft, ChevronRight, PackageOpen } from 'lucide-preact'
import { useEffect, useState } from 'preact/hooks'
import type { ModRef } from '../../shared/mods.js'
import { desktopApp } from '../transport.js'
import './mod-art.css'

type Preview = { info: ModRef; origin?: string }
export function ModArt({ info, origin = '', index = 0 }: Preview & { index?: number }) {
  const [failed, hide] = useState('')
  const source = info.cover
    ? origin + '/api/mod-art/' + info.sha256 + (index ? '/' + index : '')
    : info.preview
      ? '/art/mods/' + info.preview + '.webp'
      : ''
  return source && source !== failed ? (
    <img
      src={source}
      alt={info.name + (index ? ' screenshot ' + index : ' preview')}
      draggable={false}
      onError={() => hide(source)}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
    />
  ) : (
    <div class="art-placeholder" aria-hidden="true">
      <PackageOpen />
    </div>
  )
}

export function ModGallery({ info, origin, hero }: Preview & { hero?: boolean }) {
  const [index, show] = useState(0)
  const count = (info.screenshots ?? 0) + 1
  return (
    <div class={hero ? 'mod-gallery mod-hero' : 'mod-gallery'} data-screenshot={index !== 0}>
      <ModArt info={info} origin={origin} index={index} />
      {count > 1 && (
        <div class="mod-gallery-controls">
          <button
            type="button"
            aria-label={tr('Previous image')}
            onClick={() => show((index + count - 1) % count)}
          >
            <ChevronLeft />
          </button>
          <span aria-live="polite">
            {index + 1} / {count}
          </span>
          <button type="button" aria-label={tr('Next image')} onClick={() => show((index + 1) % count)}>
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  )
}

// Notes are fetched on demand. Treat both files as plain text, including
// Markdown, so following an author link is never required to inspect a mod.
export function ModNotes({ info, origin = '' }: Preview) {
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState<{ readme?: string; license?: string }>()
  const [error, fail] = useState(false)
  useEffect(() => {
    if (!open || notes) return
    const cancel = new AbortController()
    const timer = setTimeout(() => {
      fail(true)
      cancel.abort()
    }, 8500)
    fail(false)
    void fetch(origin + '/api/mod-notes/' + info.sha256, {
      signal: cancel.signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: desktopApp() ? { 'X-Beezers-View': location.pathname, 'X-Beezers-Public': '1' } : undefined,
    })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const { readme, license } = await response.json()
        for (const item of [readme, license])
          if (item !== undefined && (typeof item !== 'string' || item.length > 16384)) throw Error()
        if (!cancel.signal.aborted) setNotes({ readme, license })
      })
      .catch(() => {
        if (!cancel.signal.aborted) fail(true)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      clearTimeout(timer)
      cancel.abort()
    }
  }, [open, notes, origin, info.sha256])
  return (
    <details class="mod-notes mod-file" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{tr('Creator notes and license')}</summary>
      {notes ? (
        <>
          {notes.readme && <pre>{notes.readme}</pre>}
          {notes.license && (
            <>
              <h4>{tr('License')}</h4>
              <pre>{notes.license}</pre>
            </>
          )}
        </>
      ) : (
        <p role="status">{error ? tr('Could not load the notes. Reopen to retry.') : tr('Loading…')}</p>
      )}
    </details>
  )
}

export function ModSettings({ info, explain = false }: { info: ModRef; explain?: boolean }) {
  if (!info.settings?.length) return null
  return (
    <section class="mod-settings">
      <h4>{tr('World settings')}</h4>
      {explain && <p>{tr('Hosts can adjust these when creating a world.')}</p>}
      <dl>
        {info.settings.map((s) => (
          <div key={s.id}>
            <dt>{s.label}</dt>
            <dd>
              {explain && tr('Default ')}
              {'min' in s ? (
                <>
                  {s.default}
                  {s.unit && ' ' + s.unit}
                  <small>
                    {explain && tr('Range ')}
                    {s.min}–{s.max}
                    {explain && s.unit && ' ' + s.unit}
                  </small>
                </>
              ) : s.default ? (
                tr('On')
              ) : (
                tr('Off')
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
