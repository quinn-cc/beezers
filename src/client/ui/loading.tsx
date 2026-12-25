import { tr } from '../i18n.js'
import type { Catalog } from '../../shared/content.js'
import type { JoinRequest } from '../../shared/types.js'

// A lobby card already knows its world. Keep the hint in the presentation
// layer and replace it with the authoritative map on welcome.
export interface LoadingState {
  map: string
  cancel?: () => void
}
export function arenaLoading(
  request: JoinRequest,
  catalog: Catalog,
  cancel: () => void,
  name?: string,
): LoadingState | undefined {
  if (request.action === 'join' || request.action === 'watch') return { map: name ?? '', cancel }
  if (request.rules) {
    const map = catalog.maps[request.rules.map]
    if (map) return { map: map.name, cancel }
  }
}

// The first callback runs before paint. Wait for the next frame so a
// synchronous world build cannot hide the loading view. Background tabs
// may suspend animation frames entirely.
export function afterPaint() {
  return new Promise<void>((resolve) => {
    if (document.hidden) return resolve()
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(finish)
    })
    function finish() {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', finish)
      resolve()
    }
    document.addEventListener('visibilitychange', finish)
  })
}

export function Loading({ map, cancel }: LoadingState) {
  return (
    <section class="scrim arena-loading" role="status">
      <div>
        <span>{tr('Loading arena')}</span>
        <h2>{map || '\u00a0'}</h2>
        <div class="loader" />
      </div>
      {cancel && (
        <button class="secondary" onClick={cancel}>
          {tr('Cancel')}
        </button>
      )}
    </section>
  )
}
