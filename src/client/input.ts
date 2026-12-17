import type { Prefs } from './profile.js'
import { approach, clamp } from '../shared/geometry.js'
import { neutral, type Commands } from '../shared/types.js'

import { actionFor, type Action } from './bindings.js'

export type Tap = 'jump' | 'pass' | 'drop' | 'use' | 'identify' | 'restart' | 'context'
type Direction = 'forward' | 'reverse' | 'left' | 'right'
export type Shortcut = Exclude<Action, Tap | Direction | 'fire'> | 'scores' | 'up' | 'down'
function directional(key: Action): key is Direction {
  return key === 'forward' || key === 'reverse' || key === 'left' || key === 'right'
}

// Advance on the same 60 Hz clock as prediction. Short taps remain useful for
// fine adjustments and holding a key never depends on the OS repeat rate.
export class KeyDrive {
  private down = new Set<string>()
  private sampled = new Map<string, Direction>()
  private changes: { at: number; code: string; action?: Direction }[] = []
  private x = 0
  private y = 0
  press(code: string, action: Direction, at = 0) {
    this.down.add(code)
    this.changes.push({ at, code, action })
  }
  release(code: string, at = 0) {
    if (this.down.delete(code)) this.changes.push({ at, code })
  }
  get active() {
    return this.down.size > 0 || this.changes.length > 0
  }
  reset() {
    this.down.clear()
    this.sampled.clear()
    this.changes.length = 0
    this.x = this.y = 0
  }
  step(slow: boolean, response: Prefs['response'], until = Infinity) {
    // Several physics ticks can share one render callback. Consume edges
    // at their event times, preserving at least one tick for a brief tap.
    const active = new Set<Direction>()
    while (this.changes.length && this.changes[0].at <= until) {
      const { code, action } = this.changes.shift()!
      if (action) {
        this.sampled.set(code, action)
        active.add(action)
      } else this.sampled.delete(code)
    }
    for (const key of this.sampled.values()) active.add(key)
    const held = (key: Direction) => Number(active.has(key))
    const gain = slow ? 0.5 : 1
    const y = (held('forward') - (slow ? 0.5 : 1) * held('reverse')) * gain
    const forward = active.has('forward') && active.has('reverse') ? 0 : y
    const x = (held('right') - held('left')) * gain
    const ease = (v: number, target: number, rate: number) => {
      // Never coast on release. Smooth changes only the initial pickup.
      if (!target || response === 'direct') return target
      return approach(v * target < 0 ? 0 : v, target, rate)
    }
    this.x = ease(this.x, x, 0.2)
    this.y = ease(this.y, forward, 0.25)
    return { drive: this.y, turn: this.x }
  }
}

// Both the input adapter and the overlay use the same CSS pixel geometry.
// At the rim the requested speed or turn reaches 100%. A motionless pointer
// keeps its value until the driver recentres it or switches input devices.
export function steeringBox(w: number, h: number, sensitivity: number) {
  const radius = Math.min(w * 0.41, h * 0.31, (Math.min(h, w * 0.75) * (37 / 192)) / sensitivity)
  return { x: w * 0.5, y: h * 0.5, radius, dead: radius * (5 / 37) }
}
export function pointerAxes(dx: number, dy: number, radius: number, dead: number) {
  const axis = (n: number) => Math.sign(n) * clamp((Math.abs(n) - dead) / (radius - dead), 0, 1)
  return { drive: axis(-dy) || 0, turn: axis(dx) || 0 }
}

export class Controls {
  private readonly events = new AbortController()
  private keyboard = new KeyDrive()
  private firing = new Set<string>()
  private jumping = new Set<string>()
  private dead = false
  private pointerTravel = 0
  private edges = new Set<Tap>()
  private gamepad = new Set<number>()
  private pressed = false
  private onRelease = new Map<string, Action>()
  private haveTap = false
  private suspended = false
  pointer = { x: 0, y: 0, active: false }
  touch = { drive: 0, turn: 0, fire: false, jump: false }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private prefs: () => Prefs,
    private shortcut: (key: Shortcut) => void,
    private observing: () => boolean = () => false,
  ) {
    const opt = { signal: this.events.signal }
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          this.suspended ||
          e.defaultPrevented ||
          e.metaKey ||
          e.altKey ||
          (e.ctrlKey && !e.code.startsWith('Control')) ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
          return
        const action = actionFor(this.prefs().bindings, e.code, e.shiftKey)
        if (!action) return
        e.preventDefault()
        if (e.repeat && action !== 'downPage' && action !== 'upPage') return
        const { bindings, keyEdges } = this.prefs()
        const key = e.shiftKey && bindings[action].includes('Shift+' + e.code) ? 'Shift+' + e.code : e.code
        const edge = keyEdges?.[key]
        if (edge) this.onRelease.set(e.code, action)
        if (edge !== 'up') this.press(e.code, action, e.timeStamp)
      },
      opt,
    )
    window.addEventListener(
      'keyup',
      (e) => {
        const action = this.onRelease.get(e.code)
        this.onRelease.delete(e.code)
        if (!this.suspended && action) this.press(e.code, action, e.timeStamp)
        this.keyboard.release(e.code, e.timeStamp)
        this.firing.delete(e.code)
        this.jumping.delete(e.code)
      },
      opt,
    )
    window.addEventListener('blur', () => this.reset(), opt)
    document.addEventListener('visibilitychange', () => this.reset(), opt)
    document.addEventListener('pointerlockchange', () => this.clearPointer(), opt)
    document.addEventListener(
      'pointerleave',
      (e) => {
        if (e.pointerType === 'mouse' && !document.pointerLockElement) {
          this.clearPointer()
          this.pressed = false
        }
      },
      opt,
    )
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), opt)
    canvas.addEventListener('auxclick', (e) => e.preventDefault(), opt)
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (this.suspended || this.observing() || e.pointerType === 'touch') return
        if (e.button === 0) this.pressed = this.haveTap = true
        if (e.button === 1) this.tap('drop')
        if (e.button === 2) this.tap('context')
        if (this.prefs().steering === 'lock' && !document.pointerLockElement) {
          try {
            void this.canvas.requestPointerLock()?.catch(() => {})
          } catch {
            /* Absolute control remains available. */
          }
        }
        e.preventDefault()
      },
      opt,
    )
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.button === 0) this.pressed = false
      },
      opt,
    )
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerType !== 'touch') this.reset()
      },
      opt,
    )
    window.addEventListener(
      'pointermove',
      (e) => {
        if (
          this.suspended ||
          this.dead ||
          this.observing() ||
          e.pointerType === 'touch' ||
          this.prefs().steering === 'keys'
        )
          return
        const locked = document.pointerLockElement === this.canvas
        if (!locked && e.target !== this.canvas) {
          this.clearPointer()
          return
        }
        if (this.keyboard.active) return
        // The absolute cursor may have been parked at the edge of the
        // menu. Count only motion since spawn or keyboard takeover.
        if (!this.pointer.active) {
          this.pointerTravel += Math.hypot(e.movementX, e.movementY)
          if (this.pointerTravel < 12) return
          this.keyboard.reset()
        }
        if (locked) {
          const r = steeringBox(innerWidth, innerHeight, this.prefs().sensitivity).radius
          this.pointer.x = clamp(this.pointer.x + e.movementX, -r, r)
          this.pointer.y = clamp(this.pointer.y + e.movementY, -r, r)
        } else {
          this.pointer.x = e.clientX - innerWidth / 2
          this.pointer.y = e.clientY - innerHeight / 2
        }
        this.pointer.active = true
      },
      opt,
    )
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.suspended || this.observing() || e.deltaY === 0) return
        e.preventDefault()
        const up = e.deltaY < 0
        this.shortcut(
          e.shiftKey
            ? up
              ? 'closer'
              : 'farther'
            : e.ctrlKey
              ? up
                ? 'zoomIn'
                : 'zoomOut'
              : up
                ? 'up'
                : 'down',
        )
      },
      { ...opt, passive: false },
    )
  }
  tap(key: Tap) {
    this.edges.add(key)
  }
  holdFire(held: boolean) {
    this.touch.fire = held
    if (held) this.haveTap = true
  }
  suspend(blocked: boolean) {
    if (blocked && !this.suspended) {
      this.reset()
      if (document.pointerLockElement === this.canvas) document.exitPointerLock()
    }
    this.suspended = blocked
  }
  private clearPointer() {
    this.pointer.x = this.pointer.y = 0
    this.pointer.active = false
    this.pointerTravel = 0
  }
  private press(code: string, action: Action, at: number) {
    if (directional(action)) {
      this.clearPointer()
      this.keyboard.press(code, action, at)
    } else if (action === 'jump') {
      this.jumping.add(code)
      this.tap('jump')
    } else if (action === 'fire') {
      this.haveTap = true
      this.firing.add(code)
    } else if (
      action === 'drop' ||
      action === 'pass' ||
      action === 'use' ||
      action === 'identify' ||
      action === 'restart'
    )
      this.tap(action)
    else this.shortcut(action)
  }
  private reset() {
    this.onRelease.clear()
    this.keyboard.reset()
    this.firing.clear()
    this.jumping.clear()
    this.edges.clear()
    this.pressed = this.haveTap = false
    this.clearPointer()
    this.touch = { drive: 0, turn: 0, fire: false, jump: false }
  }
  get firePending() {
    if (this.suspended || document.hidden || this.observing()) return false
    return (
      this.haveTap ||
      (!this.gamepad.has(7) &&
        !!navigator.getGamepads?.().find((p) => p?.mapping === 'standard')?.buttons[7]?.pressed)
    )
  }
  read(down = false, until = Infinity, grounded = false): Commands {
    if (down) this.clearPointer()
    this.dead = down
    if (document.hidden) return neutral()
    const pad = navigator.getGamepads?.().find((p) => p?.mapping === 'standard')
    if (!pad) this.gamepad.clear()
    if (this.suspended) {
      if (!pad?.buttons[9]?.pressed) this.gamepad.delete(9)
      else if (!this.gamepad.has(9)) {
        this.gamepad.add(9)
        this.shortcut('menu')
      }
      return neutral()
    }
    const prefs = this.prefs()
    const box = steeringBox(innerWidth, innerHeight, prefs.sensitivity)
    const mouse =
      this.pointer.active && prefs.steering !== 'keys'
        ? pointerAxes(this.pointer.x, this.pointer.y, box.radius, box.dead)
        : { drive: 0, turn: 0 }
    const keys = this.keyboard.step(prefs.slow, prefs.response, until)
    let drive = keys.drive || this.touch.drive || mouse.drive
    let turn = keys.turn || this.touch.turn || mouse.turn
    let held = this.firing.size > 0 || this.pressed || this.touch.fire
    if (pad) {
      if (Math.abs(pad.axes[1]) > 0.14) drive = -pad.axes[1]
      if (Math.abs(pad.axes[0]) > 0.14) turn = pad.axes[0]
      held ||= !!pad.buttons[7]?.pressed
      pad.buttons.forEach((btn, i) => {
        if (!btn.pressed) this.gamepad.delete(i)
        else if (!this.gamepad.has(i)) {
          this.gamepad.add(i)
          if (i < 4) this.tap((['jump', 'context', 'drop', 'pass'] as const)[i])
          if (i === 5) this.tap('use')
          if (i === 7) this.haveTap = true
          if (i === 9) this.shortcut('menu')
          if (i === 8) this.shortcut('roster')
        }
      })
    }
    if (this.suspended) return neutral()
    const value: Commands = {
      drive: clamp(drive, -1, 1),
      turn: clamp(turn, -1, 1),
      fire: this.haveTap,
      held,
      // An aerial jump (Wings) still needs a fresh press.
      jump:
        this.edges.has('jump') ||
        (grounded && (this.jumping.size > 0 || this.gamepad.has(0) || this.touch.jump)),
      drop: this.edges.has('drop'),
      pass: this.edges.has('pass'),
      dash: false,
      use: !down && this.edges.has('use'),
      identify: this.edges.has('context') || this.edges.has(down ? 'restart' : 'identify'),
    }
    this.edges.clear()
    this.haveTap = false
    return value
  }
  dispose() {
    this.suspend(true)
    this.events.abort()
  }
}
