import type { Catalog } from '../../shared/content.js'
import type { JoinRequest } from '../../shared/types.js'

// Quick Play knows its world before the socket opens. Keep this same view
// mounted through the handshake and the first frame of the confirmed world.
export interface LoadingState {
  map: string
  cancel?: () => void
}
export function quickLoading(request: JoinRequest, catalog: Catalog, cancel: () => void): LoadingState | undefined {
  if (request.action !== 'quick' || !request.rules) return
  const map = catalog.maps[request.rules.map]
  if (map) return { map: map.name, cancel }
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
        <span>Loading arena</span>
        <h2>{map}</h2>
        <div class="loader" />
      </div>
      {cancel && <button class="secondary" onClick={cancel}>Cancel</button>}
    </section>
  )
}
