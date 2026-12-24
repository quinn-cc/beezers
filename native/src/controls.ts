import { ControlState, isTap } from '../../src/client/input.js'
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
export function quitsGame(e: InputEvent) {
  return (
    e.type === 'quit' ||
    (e.type === 'down' && !e.repeat && codeOf(e.code) === 'F12' && !(e.mod & (3 | 192 | 768 | 3072))) // Shift, Ctrl, Alt, GUI
  )
}
export class Controls extends ControlState {
  locked = false
  private lastX?: number
  private lastY = 0
  constructor(
    p: Prefs,
    private relative: (capture: boolean) => boolean = () => false,
  ) {
    super(() => p)
  }
  gamepad(e: Extract<InputEvent, { type: 'pad' }>, menu: boolean) {
    return this.updatePad(e.buttons, e.drive, e.turn, menu)
  }
  override tap(key: string) {
    if (isTap(key)) super.tap(key)
  }
  override reset() {
    super.reset()
    if (this.locked) this.relative(false)
    this.locked = false
    this.lastX = undefined
  }
  event(e: InputEvent, width: number, height: number) {
    if (e.type === 'blur') this.reset()
    if (e.type === 'move') {
      if (this.dead) return
      // A resize can change drawable dimensions without moving the
      // pointer. Track absolute samples in normalized window units.
      const lastX = this.lastX,
        lastY = this.lastY
      this.lastX = e.x
      this.lastY = e.y
      if (lastX === undefined && !this.locked) return
      this.steer(
        (e.x - 0.5) * width,
        (e.y - 0.5) * height,
        this.locked ? (e.dx ?? 0) : (e.x - lastX!) * width,
        this.locked ? (e.dy ?? 0) : (e.y - lastY) * height,
        this.locked,
        width,
        height,
      )
    }
    if (e.type === 'press') {
      if (this.prefs().steering === 'lock' && !this.locked) {
        this.locked = this.relative(true)
        if (this.locked) this.clearPointer()
      }
      this.mouseDown(e.button - 1)
    }
    if (e.type === 'release' && e.button === 1) this.mouseUp()
    if (e.type === 'wheel' && e.delta) return this.wheel(e.delta > 0, !!(e.mod & 3), !!(e.mod & 192))
    if (e.type !== 'up' && e.type !== 'down') return
    const at = performance.now() - e.age
    const code = codeOf(e.code)
    if (e.type === 'up') return this.keyUp(code, at)
    // SDL reports left/right bits separately for Shift, Ctrl, Alt and GUI.
    return this.keyDown(code, !!(e.mod & 3), e.repeat, at, !!(e.mod & 192), !!(e.mod & 0xf00)) ?? undefined
  }
  sample(until: number, dead: boolean, w: number, h: number, grounded = false, zoom = 1) {
    if (dead) this.lastX = undefined
    return this.commands(until, dead, w, h, grounded, zoom)
  }
}
