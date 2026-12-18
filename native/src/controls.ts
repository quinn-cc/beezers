import { clamp } from '../../src/shared/geometry.js'
import { actionFor, type Action } from '../../src/client/bindings.js'
import { KeyDrive, pointerAxes, steeringBox } from '../../src/client/input.js'
import { neutral, type Commands } from '../../src/shared/types.js'
import type { Prefs } from '../../src/client/profile.js'

// Keep SDL input independent of the canvas and Vulkan runtime so input
// handling can be tested in the browser/server build too.
export type InputEvent =
  | { type: 'quit' | 'blur' | 'focus' | 'minimize' | 'resize'; age: number }
  | { type: 'down' | 'up'; code: number; mod: number; repeat: boolean; age: number }
  | {
      type: 'press' | 'release' | 'move'
      // Window fractions, including out-of-bounds drags. Relative motion
      // stays in drawable pixels for captured steering.
      x: number
      y: number
      button: number
      dx?: number
      dy?: number
      age: number
    }
  | {
      type: 'wheel'
      delta: number
      mod: number
      age: number
      clientX: number
      clientY: number
      scrollX: number
      scrollY: number
    }
  | { type: 'pad'; buttons: number; drive: number; turn: number; age: number }
  | { type: 'text'; text: string; age: number }

// SDL scancodes and the browser's physical KeyboardEvent.code use the same
// USB positions, independently of the layout selected for chat.
const digits = '1234567890'
const keys: Record<number, string> = {
  40: 'Enter',
  41: 'Escape',
  42: 'Backspace',
  43: 'Tab',
  44: 'Space',
  45: 'Minus',
  46: 'Equal',
  47: 'BracketLeft',
  48: 'BracketRight',
  49: 'Backslash',
  51: 'Semicolon',
  52: 'Quote',
  53: 'Backquote',
  54: 'Comma',
  55: 'Period',
  56: 'Slash',
  72: 'Pause',
  73: 'Insert',
  74: 'Home',
  75: 'PageUp',
  76: 'Delete',
  77: 'End',
  78: 'PageDown',
  79: 'ArrowRight',
  80: 'ArrowLeft',
  81: 'ArrowDown',
  82: 'ArrowUp',
  84: 'NumpadDivide',
  85: 'NumpadMultiply',
  86: 'NumpadSubtract',
  87: 'NumpadAdd',
  88: 'NumpadEnter',
  99: 'NumpadDecimal',
  100: 'IntlBackslash',
  103: 'NumpadEqual',
  224: 'ControlLeft',
  225: 'ShiftLeft',
  228: 'ControlRight',
  229: 'ShiftRight',
}
export function codeOf(scan: number) {
  if (scan >= 4 && scan <= 29) return 'Key' + String.fromCharCode(61 + scan)
  if (scan >= 30 && scan <= 39) return 'Digit' + digits[scan - 30]
  if (scan >= 58 && scan <= 69) return 'F' + (scan - 57)
  if (scan >= 89 && scan <= 98) return 'Numpad' + digits[scan - 89]
  if (scan >= 104 && scan <= 115) return 'F' + (scan - 91)
  return keys[scan] ?? ''
}
export class Controls {
  readonly pointer = { x: 0, y: 0, active: false }
  private keyboard = new KeyDrive()
  private held = new Set<string>()
  private jumping = new Set<string>()
  private dead = false
  private released = new Map<string, Action>()
  private taps = new Set<Action>()
  private context = false
  private last?: { x: number; y: number }
  private moved = 0
  touch = { drive: 0, turn: 0, fire: false, jump: false }
  locked = false
  private padButtons = 0
  private pad = { drive: 0, turn: 0, fire: false }
  constructor(
    private p: Prefs,
    private relative: (capture: boolean) => boolean = () => false,
  ) {}
  gamepad(e: Extract<InputEvent, { type: 'pad' }>, menu: boolean) {
    const pressed = e.buttons & ~this.padButtons
    this.padButtons = e.buttons
    if (pressed & (1 << 9)) return 'menu'
    if (menu) return
    this.pad = {
      drive: Math.abs(e.drive) > 0.14 ? e.drive : 0,
      turn: Math.abs(e.turn) > 0.14 ? e.turn : 0,
      fire: !!(e.buttons & (1 << 7)),
    }
    if (pressed & 1) this.tap('jump')
    if (pressed & 2) this.tap('context')
    if (pressed & 4) this.tap('drop')
    if (pressed & 8) this.tap('pass')
    if (pressed & (1 << 5)) this.tap('use')
    if (pressed & (1 << 7)) this.taps.add('fire')
    if (pressed & (1 << 8)) return 'roster'
  }
  private center() {
    this.pointer.x = this.pointer.y = 0
    this.pointer.active = false
    this.moved = 0
  }
  tap(key: string) {
    if (key === 'context') this.context = true
    if (
      key === 'restart' ||
      key === 'use' ||
      key === 'identify' ||
      key === 'jump' ||
      key === 'pass' ||
      key === 'drop'
    )
      this.taps.add(key)
  }
  reset() {
    this.touch = { drive: 0, turn: 0, fire: false, jump: false }
    this.keyboard.reset()
    this.held.clear()
    this.jumping.clear()
    this.taps.clear()
    this.released.clear()
    if (this.locked) this.relative(false)
    this.locked = this.context = false
    this.pad = { drive: 0, turn: 0, fire: false }
    this.last = undefined
    this.center()
  }
  private action(a: Action, code: string, at: number) {
    if (a === 'forward' || a === 'left' || a === 'right' || a === 'reverse') {
      this.center()
      this.keyboard.press(code, a, at)
    } else if (a === 'jump') {
      this.jumping.add(code)
      this.taps.add(a)
    } else if (a === 'fire') {
      this.held.add(code)
      this.taps.add(a)
    } else if (a === 'pass' || a === 'drop' || a === 'restart' || a === 'use' || a === 'identify')
      this.taps.add(a)
    else return a
  }
  event(e: InputEvent, width: number, height: number) {
    if (e.type === 'blur') this.reset()
    if (e.type === 'move') {
      if (this.dead) return
      const last = this.last
      this.last = { x: e.x, y: e.y }
      if (this.p.steering === 'keys' || this.keyboard.active || (!last && !this.locked)) return
      const dx = this.locked ? (e.dx ?? 0) : (e.x - last!.x) * width
      const dy = this.locked ? (e.dy ?? 0) : (e.y - last!.y) * height
      this.moved += Math.hypot(dx, dy)
      if (this.moved < 12) return
      this.pointer.active = true
      if (this.locked) {
        const r = steeringBox(width, height, this.p.sensitivity).radius
        this.pointer.x = clamp(this.pointer.x + dx, -r, r)
        this.pointer.y = clamp(this.pointer.y + dy, -r, r)
      } else {
        this.pointer.x = (e.x - 0.5) * width
        this.pointer.y = (e.y - 0.5) * height
      }
    }
    if (e.type === 'press') {
      if (this.p.steering === 'lock' && !this.locked) {
        this.locked = this.relative(true)
        if (this.locked) this.center()
      }
      if (e.button === 1) this.action('fire', 'mouse', 0)
      if (e.button === 2) this.taps.add('drop')
      if (e.button === 3) this.context = true
    }
    if (e.type === 'release' && e.button === 1) this.held.delete('mouse')
    if (e.type === 'wheel') {
      if (!e.delta) return
      const up = e.delta > 0
      if (e.mod & 3) return up ? 'closer' : 'farther'
      if (e.mod & 192) return up ? 'zoomIn' : 'zoomOut'
      return up ? 'up' : 'down'
    }
    if (e.type !== 'up' && e.type !== 'down') return
    const at = performance.now() - e.age
    const code = codeOf(e.code)
    if (e.type === 'up') {
      const action = this.released.get(code)
      this.released.delete(code)
      const triggered = action ? this.action(action, code, at) : undefined
      this.held.delete(code)
      this.jumping.delete(code)
      this.keyboard.release(code, at)
      return triggered
    }
    if (e.repeat || !code) return
    const shift = !!(e.mod & 3)
    const action = actionFor(this.p.bindings, code, shift)
    if (!action) return
    const chord = shift && this.p.bindings[action].includes('Shift+' + code) ? 'Shift+' + code : code
    const edge = this.p.keyEdges[chord]
    if (edge) this.released.set(code, action)
    if (edge !== 'up') return this.action(action, code, at)
  }
  get firePending() {
    return this.taps.has('fire')
  }
  sample(until: number, dead: boolean, w: number, h: number, grounded = false): Commands {
    if (dead) {
      this.last = undefined
      this.center()
    }
    this.dead = dead
    const box = steeringBox(w, h, this.p.sensitivity)
    const mouse = this.pointer.active
      ? pointerAxes(this.pointer.x, this.pointer.y, box.radius, box.dead)
      : { drive: 0, turn: 0 }
    const keys = this.keyboard.step(this.p.slow, this.p.response, until)
    const drive = this.pad.drive || keys.drive || this.touch.drive || mouse.drive
    const turn = this.pad.turn || keys.turn || this.touch.turn || mouse.turn
    const value = {
      ...neutral(),
      drive,
      turn,
      jump:
        this.taps.has('jump') ||
        (grounded && (this.jumping.size > 0 || !!(this.padButtons & 1) || this.touch.jump)),
      drop: this.taps.has('drop'),
      fire: this.taps.has('fire'),
      held: this.held.size > 0 || this.touch.fire || this.pad.fire,
      pass: this.taps.has('pass'),
      use: !dead && this.taps.has('use'),
      identify: this.context || this.taps.has(dead ? 'restart' : 'identify'),
    }
    this.taps.clear()
    this.context = false
    return value
  }
}
