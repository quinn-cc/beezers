import type { Prefs } from './profile.js'
import { approach, clamp } from '../shared/geometry.js'
import { cockpitAngle, defaultHorizontal } from '../shared/vision.js'
import { neutral, type Commands } from '../shared/types.js'

import { actionFor, type Action } from './bindings.js'

const taps = ['jump', 'pass', 'drop', 'use', 'identify', 'restart', 'context'] as const
export type Tap = (typeof taps)[number]
export function isTap(value: string): value is Tap {
  return (taps as readonly string[]).includes(value)
}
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
  step(slow: boolean, response: Prefs['response'], until = Infinity, zoom = 1) {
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
    // Scale after smoothing, so a held turn adjusts on the very first zoomed tick.
    return { drive: this.y, turn: this.x * (cockpitAngle(zoom) / defaultHorizontal) }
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

const trigger = 1 << 7
const useButton = 1 << 5
const start = 1 << 9
const axesAndButtons = () => ({ drive: 0, turn: 0, fire: false, jump: false })

// Browser and SDL adapters supply coordinates, timestamps and physical keys.
// A control edge is consumed once, on the same prediction step in both clients.
export abstract class ControlState {
  private keyboard = new KeyDrive()
  private firing = new Set<string>()
  private jumping = new Set<string>()
  private onRelease = new Map<string, Action>()
  private edges = new Set<Tap | 'fire'>()
  private pointerTravel = 0
  private padButtons = 0
  private padActive = false
  get usingGamepad() {
    return this.padActive
  }
  private pad = axesAndButtons()
  private fingers = axesAndButtons()
  protected dead = false
  readonly pointer = { x: 0, y: 0, active: false }

  protected constructor(protected prefs: () => Prefs) {}

  tap(key: Tap) {
    this.edges.add(key)
  }
  get touch() {
    return this.fingers
  }
  set touch(next) {
    // A native touch packet can press and release between two samples.
    this.holdFire(next.fire)
    this.fingers = next
  }
  holdFire(held: boolean) {
    if (held && !this.fingers.fire) this.edges.add('fire')
    this.fingers.fire = held
  }
  protected clearPointer() {
    this.pointer.x = this.pointer.y = 0
    this.pointer.active = false
    this.pointerTravel = 0
  }
  protected mouseDown(button: number) {
    this.padActive = false
    if (button === 0) {
      this.firing.add('mouse')
      this.edges.add('fire')
    } else if (button === 1) this.tap('drop')
    else if (button === 2) this.tap('context')
  }
  protected mouseUp() {
    this.firing.delete('mouse')
  }
  protected steer(x: number, y: number, dx: number, dy: number, locked: boolean, w: number, h: number) {
    if (this.dead || this.keyboard.active || this.prefs().steering === 'keys') return
    // A parked cursor at the edge of the menu must not steer at spawn.
    if (!this.pointer.active) {
      this.pointerTravel += Math.hypot(dx, dy)
      if (this.pointerTravel < 12) return
      this.keyboard.reset()
    }
    if (locked) {
      const r = steeringBox(w, h, this.prefs().sensitivity).radius
      this.pointer.x = clamp(this.pointer.x + dx, -r, r)
      this.pointer.y = clamp(this.pointer.y + dy, -r, r)
    } else {
      this.pointer.x = x
      this.pointer.y = y
    }
    this.pointer.active = true
    if (Math.abs(dx) + Math.abs(dy) > 1) this.padActive = false
  }
  protected wheel(up: boolean, shift: boolean, ctrl: boolean) {
    if (shift) return up ? 'closer' : 'farther'
    if (ctrl) return up ? 'zoomIn' : 'zoomOut'
    return up ? 'up' : 'down'
  }
  private press(code: string, action: Action, at: number) {
    if (directional(action)) {
      this.clearPointer()
      this.keyboard.press(code, action, at)
    } else if (action === 'fire') {
      this.firing.add(code)
      this.edges.add('fire')
    } else if (isTap(action)) {
      if (action === 'jump') this.jumping.add(code)
      this.tap(action)
    } else return action
  }
  // null leaves an unbound key to the browser. A consumed gameplay
  // action returns no shortcut but still cancels the default key action.
  protected keyDown(
    code: string,
    shift: boolean,
    repeat: boolean,
    at: number,
    ctrl: boolean,
    system: boolean,
  ) {
    if (system || (ctrl && !code.startsWith('Control'))) return null
    const { bindings, keyEdges } = this.prefs()
    const action = actionFor(bindings, code, shift)
    if (!action) return null
    this.padActive = false
    if (repeat && action !== 'downPage' && action !== 'upPage') return
    const chord = shift && bindings[action].includes('Shift+' + code) ? 'Shift+' + code : code
    const edge = keyEdges[chord]
    if (edge) this.onRelease.set(code, action)
    if (edge !== 'up') return this.press(code, action, at)
  }
  protected keyUp(code: string, at: number) {
    const action = this.onRelease.get(code)
    this.onRelease.delete(code)
    const shortcut = action ? this.press(code, action, at) : undefined
    this.keyboard.release(code, at)
    this.firing.delete(code)
    this.jumping.delete(code)
    return shortcut
  }
  protected get triggerHeld() {
    return !!(this.padButtons & trigger)
  }
  protected get useHeld() {
    return !!(this.padButtons & useButton)
  }
  // SDL supplies the same standard button indices as the Gamepad API.
  protected updatePad(buttons: number, drive: number, turn: number, menu: boolean) {
    const pressed = buttons & ~this.padButtons
    this.padButtons = buttons
    // An idle connected pad (including slight stick drift) shouldn't replace
    // a player's chosen key in the HUD.
    if (pressed || (!menu && (Math.abs(drive) > 0.2 || Math.abs(turn) > 0.2))) this.padActive = true
    if (pressed & start) return 'menu'
    if (menu) return
    this.pad.drive = Math.abs(drive) > 0.14 ? drive : 0
    this.pad.turn = Math.abs(turn) > 0.14 ? turn : 0
    this.pad.fire = this.triggerHeld
    this.pad.jump = !!(buttons & 1)
    if (pressed & 1) this.tap('jump')
    if (pressed & 2) this.tap('context')
    if (pressed & 4) this.tap('drop')
    if (pressed & 8) this.tap('pass')
    if (pressed & useButton) this.tap('use')
    if (pressed & trigger) this.edges.add('fire')
    if (pressed & (1 << 8)) return 'roster'
  }
  protected reset() {
    this.onRelease.clear()
    this.keyboard.reset()
    this.firing.clear()
    this.jumping.clear()
    this.edges.clear()
    this.clearPointer()
    // Keep the physical button mask so holding Start cannot toggle twice.
    this.pad = axesAndButtons()
    this.fingers = axesAndButtons()
  }
  get firePending() {
    return this.edges.has('fire')
  }
  get usePending() {
    return this.edges.has('use')
  }
  protected commands(
    until: number,
    dead: boolean,
    w: number,
    h: number,
    grounded: boolean,
    zoom: number,
  ): Commands {
    if (dead) this.clearPointer()
    this.dead = dead
    const prefs = this.prefs()
    const keys = this.keyboard.step(prefs.slow, prefs.response, until, zoom)
    let drive = this.pad.drive || keys.drive || this.touch.drive
    let turn = this.pad.turn || keys.turn || this.touch.turn
    if (this.pointer.active && prefs.steering !== 'keys') {
      const box = steeringBox(w, h, prefs.sensitivity)
      const mouse = pointerAxes(this.pointer.x, this.pointer.y, box.radius, box.dead)
      drive ||= mouse.drive
      turn ||= mouse.turn
    }
    const value: Commands = {
      drive: clamp(drive, -1, 1),
      turn: clamp(turn, -1, 1),
      fire: this.edges.has('fire'),
      held: this.firing.size > 0 || this.touch.fire || this.pad.fire,
      // An aerial jump (Wings) still needs a fresh press.
      jump:
        this.edges.has('jump') || (grounded && (this.jumping.size > 0 || this.pad.jump || this.touch.jump)),
      drop: this.edges.has('drop'),
      pass: this.edges.has('pass'),
      dash: false,
      use: !dead && this.edges.has('use'),
      identify: this.edges.has('context') || this.edges.has(dead ? 'restart' : 'identify'),
    }
    this.edges.clear()
    return value
  }
}

const browserPad = () => navigator.getGamepads?.().find((p) => p?.mapping === 'standard')

export class Controls extends ControlState {
  private readonly events = new AbortController()
  private suspended = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    prefs: () => Prefs,
    private shortcut: (key: Shortcut) => void,
    private observing: () => boolean = () => false,
  ) {
    super(prefs)
    const opt = { signal: this.events.signal }
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          this.suspended ||
          e.defaultPrevented ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
          return
        const key = this.keyDown(e.code, e.shiftKey, e.repeat, e.timeStamp, e.ctrlKey, e.metaKey || e.altKey)
        if (key !== null) e.preventDefault()
        if (key) this.shortcut(key)
      },
      opt,
    )
    window.addEventListener(
      'keyup',
      (e) => {
        const key = this.keyUp(e.code, e.timeStamp)
        if (key && !this.suspended) this.shortcut(key)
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
          this.mouseUp()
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
        this.mouseDown(e.button)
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
        if (e.button === 0) this.mouseUp()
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
        if (this.suspended || this.observing() || e.pointerType === 'touch') return
        const locked = document.pointerLockElement === this.canvas
        if (!locked && e.target !== this.canvas) {
          this.clearPointer()
          return
        }
        this.steer(
          e.clientX - innerWidth / 2,
          e.clientY - innerHeight / 2,
          e.movementX,
          e.movementY,
          locked,
          innerWidth,
          innerHeight,
        )
      },
      opt,
    )
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.suspended || this.observing() || e.deltaY === 0) return
        e.preventDefault()
        this.shortcut(this.wheel(e.deltaY < 0, e.shiftKey, e.ctrlKey))
      },
      { ...opt, passive: false },
    )
  }
  suspend(blocked: boolean) {
    if (blocked && !this.suspended) {
      this.reset()
      if (document.pointerLockElement === this.canvas) document.exitPointerLock()
    }
    this.suspended = blocked
  }
  override get firePending() {
    if (this.suspended || document.hidden || this.observing()) return false
    return super.firePending || (!this.triggerHeld && !!browserPad()?.buttons[7]?.pressed)
  }
  override get usePending() {
    if (this.suspended || document.hidden || this.observing()) return false
    return super.usePending || (!this.useHeld && !!browserPad()?.buttons[5]?.pressed)
  }
  read(down = false, until = Infinity, grounded = false, zoom = 1): Commands {
    if (document.hidden) return neutral()
    const pad = browserPad()
    let buttons = 0
    if (pad) for (let i = 0; i < 10; i++) if (pad.buttons[i]?.pressed) buttons |= 1 << i
    const menu = this.suspended
    const shortcut = this.updatePad(buttons, -(pad?.axes[1] ?? 0), pad?.axes[0] ?? 0, menu)
    if (shortcut) this.shortcut(shortcut)
    if (menu || this.suspended) return neutral()
    return this.commands(until, down, innerWidth, innerHeight, grounded, zoom)
  }
  dispose() {
    this.suspend(true)
    this.events.abort()
  }
}
