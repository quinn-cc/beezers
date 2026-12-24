import { parse, type Expression, type Node, type Statement } from 'acorn'
import type { Extension, Trigger } from './mod-effects.js'
import type { Pilot } from './types.js'

// Acorn supplies syntax only. Translate the allowlisted tree into a small
// set of game-owned operations. No source text is evaluated by JavaScript.
export const MAX_SCRIPT_BYTES = 12 * 1024
type Event = Trigger['on']
type Action = Trigger['effect']
type Scalar = number | string | boolean
type Context = {
  pilot: Pilot
  gravity: number
  speed: number
  jump: number
  impact: number
  settings: Readonly<Record<string, number | boolean>>
  emit: (effect: Trigger) => void
}
type Handler = (context: Context) => void
type Formula = {
  type: 'number' | 'string' | 'boolean'
  read: (context: Context) => Scalar | undefined
  range?: [number, number]
}
const events = new Set<Event>(['jump', 'dash', 'land', 'warp', 'pickup'])
const effects = new Set<Action>(['pulse', 'surge', 'decoy', 'mine', 'repair'])
const state = new Map<string, Formula>([
  ['pilot.flag', { type: 'string', read: (c) => c.pilot.flag }],
  ['pilot.team', { type: 'string', read: (c) => c.pilot.team }],
  ['pilot.teamFlag', { type: 'string', read: (c) => c.pilot.teamFlag }],
  ['pilot.grounded', { type: 'boolean', read: (c) => c.pilot.grounded }],
  ['pilot.bot', { type: 'boolean', read: (c) => c.pilot.bot }],
  ['pilot.jumps', { type: 'number', read: (c) => c.pilot.jumps }],
  ['pilot.health', { type: 'number', read: (c) => c.pilot.hp }],
  ['pilot.speed', { type: 'number', read: (c) => Math.hypot(c.pilot.vx, c.pilot.vz) }],
  ['world.gravity', { type: 'number', read: (c) => c.gravity }],
  ['world.speed', { type: 'number', read: (c) => c.speed }],
  ['world.jump', { type: 'number', read: (c) => c.jump }],
  ['event.impact', { type: 'number', read: (c) => c.impact }],
])
const math = new Map<string, (a: number, b: number) => number | boolean>([
  ['+', (a, b) => a + b],
  ['-', (a, b) => a - b],
  ['*', (a, b) => a * b],
  ['/', (a, b) => a / b],
  ['%', (a, b) => a % b],
  ['<', (a, b) => a < b],
  ['<=', (a, b) => a <= b],
  ['>', (a, b) => a > b],
  ['>=', (a, b) => a >= b],
])

function reject(node: Node, reason: string): never {
  throw Error('Script line ' + node.loc?.start.line + ' · ' + reason)
}
function bounded(n: number) {
  return Number.isFinite(n) && Math.abs(n) <= 1_000_000
}
function readMember(
  node: Extract<Expression, { type: 'MemberExpression' }>,
  pack: Extension,
  used: Set<string>,
): Formula {
  const object = node.object
  const property = node.property
  if (node.optional || object.type !== 'Identifier') reject(node, 'Use a direct game or setting field.')
  const key =
    !node.computed && property.type === 'Identifier'
      ? property.name
      : node.computed &&
          object.name === 'settings' &&
          property.type === 'Literal' &&
          typeof property.value === 'string'
        ? property.value
        : undefined
  if (!key) reject(node, 'Dynamic property names are unavailable.')
  if (object.name !== 'settings') {
    const field = state.get(object.name + '.' + key)
    if (!field) reject(node, 'Unknown game field.')
    return field
  }
  const field = pack.settings?.find((s) => s.id === key)
  if (!field) reject(node, 'Unknown mod setting ' + key + '.')
  used.add(key)
  return {
    type: 'min' in field ? 'number' : 'boolean',
    read: (c) => c.settings[key],
    range: 'min' in field ? [field.min, field.max] : undefined,
  }
}

export function validateScript(script: string, pack: Extension) {
  if (new TextEncoder().encode(script).byteLength > MAX_SCRIPT_BYTES) throw Error('Script exceeds 12 KiB.')
  let program
  try {
    program = parse(script, {
      ecmaVersion: 2020,
      sourceType: 'script',
      locations: true,
      preserveParens: true,
    })
  } catch (error) {
    throw Error(
      'Invalid script in ' +
        pack.id +
        '. ' +
        (error instanceof SyntaxError ? error.message : 'Check nesting.'),
    )
  }
  const handlers = new Map<Event, Handler>()
  const actions = new Set<string>()
  const used = new Set<string>()
  let nodes = 0,
    calls = 0
  function visit(node: Node, depth: number) {
    if (++nodes > 160 || depth > 12) reject(node, 'Script exceeds the size or nesting limit.')
  }
  function expression(node: Expression, depth: number): Formula {
    visit(node, depth)
    if (node.type === 'ParenthesizedExpression') return expression(node.expression, depth + 1)
    if (node.type === 'Literal') {
      const value = node.value
      if (typeof value === 'number' && bounded(value))
        return { type: 'number', read: () => value, range: [value, value] }
      if (typeof value === 'boolean') return { type: 'boolean', read: () => value }
      if (typeof value === 'string' && value.length <= 32) return { type: 'string', read: () => value }
      reject(node, 'Use a bounded number, boolean or short string.')
    }
    if (node.type === 'MemberExpression') return readMember(node, pack, used)
    if (node.type === 'UnaryExpression') {
      const a = expression(node.argument, depth + 1)
      if (node.operator === '!' && a.type === 'boolean')
        return {
          type: 'boolean',
          read: (c) => {
            const v = a.read(c)
            return v === undefined ? undefined : !v
          },
        }
      if (node.operator === '-' && a.type === 'number')
        return {
          type: 'number',
          range: a.range && [-a.range[1], -a.range[0]],
          read: (c) => {
            const v = a.read(c)
            return typeof v === 'number' ? -v : undefined
          },
        }
      reject(node, 'Use ! on a boolean or - on a number.')
    }
    if (node.type === 'LogicalExpression') {
      const a = expression(node.left, depth + 1),
        b = expression(node.right, depth + 1)
      const op = node.operator
      if (a.type !== 'boolean' || b.type !== 'boolean' || (op !== '&&' && op !== '||'))
        reject(node, 'Combine boolean tests using && or ||.')
      return {
        type: 'boolean',
        read: (c) => {
          const x = a.read(c)
          if (x === undefined) return
          return (op === '&&' ? x : !x) ? b.read(c) : x
        },
      }
    }
    if (node.type === 'BinaryExpression' && node.left.type !== 'PrivateIdentifier') {
      const a = expression(node.left, depth + 1),
        b = expression(node.right, depth + 1)
      const op = node.operator
      if ((op === '===' || op === '!==') && a.type === b.type)
        return {
          type: 'boolean',
          read: (c) => {
            const x = a.read(c),
              y = b.read(c)
            if (x === undefined || y === undefined) return
            return op === '===' ? x === y : x !== y
          },
        }
      const calculate = math.get(op)
      if (!calculate || a.type !== 'number' || b.type !== 'number')
        reject(node, 'Unsupported comparison or arithmetic.')
      return {
        type: ['<', '>', '<=', '>='].includes(op) ? 'boolean' : 'number',
        read: (c) => {
          const x = a.read(c),
            y = b.read(c)
          if (typeof x !== 'number' || typeof y !== 'number') return
          const result = calculate(x, y)
          return typeof result === 'boolean' || bounded(result) ? result : undefined
        },
      }
    }
    reject(node, 'Use only game fields, settings, literals and basic arithmetic.')
  }
  function statement(node: Statement, on: Event, depth: number): Handler {
    visit(node, depth)
    if (node.type === 'BlockStatement') {
      const steps = node.body.map((s) => statement(s, on, depth + 1))
      return (c) => {
        for (const step of steps) step(c)
      }
    }
    if (node.type === 'IfStatement') {
      const guard = expression(node.test, depth + 1)
      if (guard.type !== 'boolean') reject(node, 'An if condition must be boolean.')
      const yes = statement(node.consequent, on, depth + 1)
      const no = node.alternate && statement(node.alternate, on, depth + 1)
      return (c) => {
        const value = guard.read(c)
        if (value === true) yes(c)
        else if (value === false) no?.(c)
      }
    }
    if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression')
      reject(node, 'Expected an effect or if statement.')
    const call = node.expression
    if (call.optional || call.callee.type !== 'Identifier') reject(node, 'Call an approved effect directly.')
    const effect = call.callee.name as Action
    if (!effects.has(effect)) reject(node, 'Unknown effect.')
    if (++calls > 4) reject(node, 'Each handler can contain at most four effects.')
    const single = effect === 'mine' || effect === 'repair'
    if (call.arguments.length !== (single ? 1 : 2)) reject(node, 'Check the arguments to ' + effect + '.')
    function number(index: number, min: number, max: number) {
      const arg = call.arguments[index]
      if (arg.type === 'SpreadElement') reject(arg, 'Use a numeric argument.')
      const value = expression(arg, depth + 1)
      if (value.type !== 'number' || (value.range && (value.range[0] < min || value.range[1] > max)))
        reject(arg, effect + ' expects a value between ' + min + ' and ' + max + '.')
      return (c: Context) => {
        const v = value.read(c)
        return typeof v === 'number' && v >= min && v <= max ? v : undefined
      }
    }
    const cooldown = number(single ? 0 : 1, 1, 60)
    const amount = single ? undefined : effect === 'pulse' ? number(0, 2, 24) : number(0, 0.25, 6)
    actions.add(on + '/' + effect)
    return (c) => {
      const seconds = cooldown(c)
      if (seconds === undefined) return
      const common = { on, cooldown: seconds, minImpact: 0 }
      if (effect === 'mine' || effect === 'repair') return c.emit({ ...common, effect })
      const value = amount?.(c)
      if (value === undefined) return
      if (effect === 'pulse') c.emit({ ...common, effect, radius: value })
      else c.emit({ ...common, effect, duration: value })
    }
  }
  for (const fn of program.body) {
    if (fn.type !== 'FunctionDeclaration' || !fn.id || fn.async || fn.generator || fn.params.length)
      reject(fn, 'Use a named event function with no parameters.')
    const on = fn.id.name as Event
    if (!events.has(on) || handlers.has(on)) reject(fn, 'Unknown or duplicate event handler.')
    calls = 0
    handlers.set(on, statement(fn.body, on, 0))
    if (!calls) reject(fn, 'A handler must produce an effect.')
  }
  if (!handlers.size) throw Error('Add an event handler to ' + pack.id + '.')
  return { handlers, actions, used }
}
