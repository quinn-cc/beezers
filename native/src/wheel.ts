import type { ToView } from './ipc.js'

// Offscreen WebKit doesn't share the SDL window's scroll device or
// pointer. Apply the signed distance once, to the innermost scroll area.
const rest = new WeakMap<Element, { x: number; y: number }>()
export function wheel({ x, y, dx, dy }: Extract<ToView, { type: 'wheel' }>) {
  const target = document.elementFromPoint(x * innerWidth, y * innerHeight)
  if (!target) return
  const popup = target.closest('[role="dialog"]')
  let el: Element | null = target
  const vertical = Math.abs(dy) >= Math.abs(dx)
  while (el) {
    const style = getComputedStyle(el)
    const overflow = vertical ? style.overflowY : style.overflowX
    const length = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
    if ((overflow === 'auto' || overflow === 'scroll') && length > 0) break
    // An open list owns its wheel, even at the end. Do not move the
    // settings behind it or a game camera behind the settings.
    if (el.classList.contains('native-shield')) return
    el = el.parentElement
  }
  if (!el && vertical) el = popup?.querySelector('.pop-body') ?? null
  if (!el) return
  const px = Math.min(72, Math.max(32, Math.round((parseFloat(getComputedStyle(el).fontSize) || 16) * 3)))
  const carried = rest.get(el) ?? { x: 0, y: 0 }
  const sx = dx * px + carried.x,
    sy = dy * px + carried.y
  const ix = Math.round(sx),
    iy = Math.round(sy)
  rest.set(el, { x: sx - ix, y: sy - iy })
  if (iy) el.scrollTop += iy
  if (ix) el.scrollLeft += ix
}
