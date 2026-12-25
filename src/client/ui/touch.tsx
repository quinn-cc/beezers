import { tr } from '../i18n.js'
import { useEffect, useRef } from 'preact/hooks'
import type { TargetedPointerEvent } from 'preact'
import { Diamond, Scan, Crosshair, MoveUp, Send, X } from 'lucide-preact'
import { clamp } from '../../shared/geometry.js'
import type { MatchView as Session } from './contract.js'

export function Touch({ session: s, action }: { session: Session; action?: string }) {
  const controls = s.controls,
    me = s.viewer
  const knob = useRef<HTMLElement>(null)
  const owner = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      controls.touch.drive = controls.touch.turn = 0
      controls.touch.jump = false
      controls.holdFire(false)
    },
    [controls],
  )
  const cancel = () => {
    owner.current = undefined
    controls.touch.drive = controls.touch.turn = 0
    if (knob.current) knob.current.style.transform = ''
  }
  function move(e: TargetedPointerEvent<HTMLDivElement>) {
    if (owner.current !== e.pointerId) return
    const rect = e.currentTarget.getBoundingClientRect(),
      r = rect.width * 0.33
    const x = (e.clientX - rect.x - rect.width * 0.5) / r,
      y = (e.clientY - rect.y - rect.height * 0.5) / r
    const d = Math.max(1, Math.hypot(x, y))
    controls.touch.drive = Math.abs(y) < 0.12 ? 0 : clamp(-y, -1, 1)
    controls.touch.turn = Math.abs(x) < 0.12 ? 0 : clamp(x, -1, 1)
    if (knob.current) knob.current.style.transform = 'translate(' + (x / d) * r + 'px,' + (y / d) * r + 'px)'
  }
  const flag = s.arena.catalog.flags[me?.flag]
  return (
    <div class="touch-play" data-ui-sound="none">
      <div
        class="stick"
        role="application"
        aria-label={tr('Drive and steer')}
        onPointerDown={(e) => {
          if (owner.current !== undefined) return
          owner.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }}
        onPointerMove={move}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
      >
        <span ref={knob} />
      </div>
      <div class="touch-actions">
        <button
          class="fire"
          aria-label={tr('Fire')}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            controls.holdFire(true)
          }}
          onLostPointerCapture={() => controls.holdFire(false)}
          onPointerCancel={() => controls.holdFire(false)}
        >
          <Crosshair />
        </button>
        {(s.arena.rules.jump || !!flag?.motion.lift) && flag?.motion.lift !== 0 && (
          <button
            class="jump"
            aria-label={tr('Jump')}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              controls.touch.jump = true
              controls.tap('jump')
            }}
            onLostPointerCapture={() => (controls.touch.jump = false)}
            onPointerCancel={() => (controls.touch.jump = false)}
          >
            <MoveUp />
          </button>
        )}
        <button
          class="boost"
          aria-label={me?.hp ? tr('Identify') : tr('Restart')}
          onPointerDown={() => controls.tap('context')}
        >
          <Scan />
        </button>
        {((flag && !flag.sticky) || me?.teamFlag) && (
          <button class="drop" aria-label={tr('Drop flag')} onPointerDown={() => controls.tap('drop')}>
            <X />
          </button>
        )}
        {action && (
          <button class="use" aria-label={action} onPointerDown={() => controls.tap('use')}>
            <Diamond />
          </button>
        )}
        {me?.teamFlag && (
          <button class="pass" aria-label={tr('Pass objective')} onPointerDown={() => controls.tap('pass')}>
            <Send />
          </button>
        )}
      </div>
    </div>
  )
}
