export type MenuCue = 'pickup' | 'drop'

// Non-button dismissals (Escape and the area outside a dialog) call this
// only when they actually close something. Do not listen to raw keystrokes.
export function menuDismissed() {
  document.dispatchEvent(new Event('beezers-dismiss'))
}

export function mountMenuSounds(root: HTMLElement, play: (cue: MenuCue) => void) {
  // Click is the common activation for mouse, touch, Enter and Space.
  // Remember the intent before the handler replaces the button, then play
  // after it has applied preferences or stopped the old match's sounds.
  const pending = new WeakMap<MouseEvent, MenuCue>()
  root.addEventListener(
    'click',
    (e) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return
      const button = e.target.closest('button')
      if (!button || button.matches(':disabled, [aria-disabled="true"]') || button.closest('[inert]')) return
      const cue = button.closest<HTMLElement>('[data-ui-sound]')?.dataset.uiSound
      if (cue !== 'none') pending.set(e, cue === 'drop' ? 'drop' : 'pickup')
    },
    true,
  )
  root.addEventListener('click', (e) => {
    const cue = pending.get(e)
    if (cue && !e.defaultPrevented) play(cue)
  })
  document.addEventListener('beezers-dismiss', () => play('drop'))
}
