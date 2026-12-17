import { menuDismissed } from '../../src/client/ui/menu-sounds.js'

// A WebKit popup normally lives in another native window, which cannot
// be captured in our offscreen surface. Keep the real select and its
// change handlers, and place its list within the composited interface.
export function mountSelectMenus() {
  let close: (() => void) | undefined
  function open(select: HTMLSelectElement) {
    if (select.disabled || select.multiple || !select.options.length) return
    close?.()
    select.focus()
    const box = select.getBoundingClientRect()
    const shield = document.createElement('div')
    shield.className = 'native-shield'
    const list = document.createElement('div')
    list.className = 'native-list'
    list.tabIndex = -1
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', select.getAttribute('aria-label') || 'Options')
    const style = getComputedStyle(select)
    list.style.font = style.font
    const width = Math.min(innerWidth - 20, Math.max(box.width, 180))
    list.style.width = width + 'px'
    list.style.left = Math.min(innerWidth - width - 10, Math.max(10, box.x)) + 'px'
    const below = innerHeight - box.bottom
    if (below > box.top || below > 260) {
      list.style.top = box.bottom + 'px'
      list.style.maxHeight = Math.max(88, below - 10) + 'px'
    } else {
      list.style.bottom = innerHeight - box.top + 'px'
      list.style.maxHeight = Math.max(88, box.top - 10) + 'px'
    }
    shield.append(list)
    let chosen = select.selectedIndex
    function pick(i: number) {
      if (!select.isConnected || !select.options[i] || select.options[i].disabled) return
      close?.()
      if (select.selectedIndex === i) return
      select.selectedIndex = i
      for (const type of ['input', 'change']) select.dispatchEvent(new Event(type, { bubbles: true }))
    }
    const items = Array.from(select.options, (o, i) => {
      const el = document.createElement('div')
      el.role = 'option'
      el.id = 'choice-' + i
      el.textContent = o.label
      el.setAttribute('aria-selected', String(o.selected))
      if (o.disabled) el.setAttribute('aria-disabled', 'true')
      el.onpointermove = () => {
        if (!o.disabled) highlight(i, false)
      }
      el.onclick = () => pick(i)
      list.append(el)
      return el
    })
    function highlight(i: number, scroll = true) {
      items[chosen]?.classList.remove('active')
      chosen = i
      const next = items[chosen]
      if (!next) return
      next.classList.add('active')
      list.setAttribute('aria-activedescendant', next.id)
      if (scroll) next.scrollIntoView({ block: 'nearest' })
    }
    shield.onmousedown = (ev) => {
      if (ev.target === shield) {
        ev.preventDefault()
        close?.()
        menuDismissed()
      }
    }
    let prefix = '',
      typed = 0
    function key(e: KeyboardEvent) {
      if (e.key === 'F5' || e.key === 'F1') return
      e.stopImmediatePropagation()
      if (e.key === 'Tab') {
        close?.()
        return
      }
      e.preventDefault()
      if (e.key === 'Escape') {
        close?.()
        menuDismissed()
        return
      }
      if (e.key === 'Enter' || e.key === ' ') {
        pick(chosen)
        return
      }
      if (e.key.length === 1) {
        const now = performance.now()
        prefix = (now - typed > 800 ? '' : prefix) + e.key.toLowerCase()
        typed = now
        const match = items.findIndex(
          (el, i) => !select.options[i].disabled && el.textContent?.toLowerCase().startsWith(prefix),
        )
        if (match >= 0) highlight(match)
        return
      }
      const dir = e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'PageDown' ? 1 : -1
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) return
      let i =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? items.length - 1
            : Math.max(0, Math.min(items.length - 1, chosen + (e.key.startsWith('Page') ? 7 : 1) * dir))
      while (select.options[i]?.disabled) i += dir
      if (items[i]) highlight(i)
    }
    const hide = () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', hide)
      observer.disconnect()
      shield.remove()
      close = undefined
      if (select.isConnected) select.focus()
    }
    const observer = new MutationObserver(() => {
      if (!select.isConnected) hide()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    close = hide
    document.body.append(shield)
    list.focus()
    highlight(chosen)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', hide)
  }
  window.addEventListener(
    'mousedown',
    (e) => {
      if (e.button === 0 && e.target instanceof HTMLSelectElement) {
        e.preventDefault()
        e.stopImmediatePropagation()
        open(e.target)
      }
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        !close &&
        e.target instanceof HTMLSelectElement &&
        [' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        open(e.target)
      }
    },
    true,
  )
}
