import { z } from 'zod'
import { id, type Rules } from './content.js'
import { validateScript } from './mod-script.js'

// Every trigger is a host-owned operation. Pack authors can wire an event to
// an effect, using a constant or the ID of one of the pack's room settings.
const key = id.refine((s) => s !== 'constructor')
const label = z
  .string()
  .trim()
  .min(1)
  .max(36)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const field = z.strictObject({ id: key, label })
const scalar = z.number().min(-1_000_000).max(1_000_000)
export const settingsSchema = z
  .array(
    z.union([
      field.extend({ default: z.boolean() }),
      field.extend({
        default: scalar,
        min: scalar,
        max: scalar,
        unit: label.max(10).optional(),
      }),
    ]),
  )
  .min(1)
  .max(8)
const number = z.union([z.number(), key])
const event = z.strictObject({
  on: z.enum(['jump', 'dash', 'land', 'warp', 'pickup']),
  cooldown: number,
  enabled: z.union([z.boolean(), key]).optional(),
  minImpact: number.optional(),
})
export const triggersSchema = z
  .array(
    z.discriminatedUnion('effect', [
      event.extend({ effect: z.literal('pulse'), radius: number }),
      event.extend({ effect: z.literal('decoy'), duration: number }),
      event.extend({ effect: z.literal('surge'), duration: number }),
      event.extend({ effect: z.literal('repair') }),
      event.extend({ effect: z.literal('mine') }),
    ]),
  )
  .min(1)
  .max(4)

export interface Extension {
  id: string
  script?: string
  settings?: z.infer<typeof settingsSchema>
  triggers?: z.infer<typeof triggersSchema>
}
type Effect =
  | { effect: 'pulse'; radius: number }
  | { effect: 'decoy' | 'surge'; duration: number }
  | { effect: 'repair' | 'mine' }
export type Trigger = {
  on: z.infer<typeof event>['on']
  cooldown: number
  minImpact: number
} & Effect

// Resolve against the selected, verified pack definitions. No trigger or
// allowed range can come from a join request. Check the complete range of
// every binding so an author cannot expose a setting the host cannot run.
export function resolveTriggers(extensions: readonly Extension[] = [], values: Rules['modSettings'] = {}) {
  const result: Trigger[] = []
  const scripts: Array<{
    handlers: ReturnType<typeof validateScript>['handlers']
    settings: Record<string, number | boolean>
  }> = []
  const actions = new Set<string>()
  function reserve(action: string) {
    if (actions.has(action)) throw Error('Two triggers use ' + action + '. Choose one.')
    actions.add(action)
  }
  for (const mod of Object.keys(values))
    if (!extensions.some((e) => e.id === mod && e.settings?.length))
      throw Error('Unknown mod settings for ' + mod + '.')
  for (const pack of extensions) {
    const definitions = new Map((pack.settings ?? []).map((s) => [s.id, s]))
    if (definitions.size !== (pack.settings?.length ?? 0))
      throw Error('Duplicate setting in ' + pack.id + '.')
    const overrides = Object.hasOwn(values, pack.id) ? values[pack.id] : {}
    for (const key of Object.keys(overrides))
      if (!definitions.has(key)) throw Error('Unknown setting ' + pack.id + '.' + key + '.')
    const used = new Set<string>()
    const read = (id: string) => {
      const field = definitions.get(id)
      if (!field) throw Error('Unknown setting ' + pack.id + '.' + id + '.')
      used.add(id)
      const value = Object.hasOwn(overrides, id) ? overrides[id] : field.default
      if ('min' in field) {
        const { min, max } = field
        if (
          min >= max ||
          field.default < min ||
          field.default > max ||
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < min ||
          value > max
        )
          throw Error(field.label + ' must be between ' + min + ' and ' + max + '.')
      } else if (typeof value !== 'boolean') throw Error(field.label + ' must be on or off.')
      return { value, field }
    }
    function numeric(source: number | string, min: number, max: number) {
      if (typeof source === 'number') {
        if (source >= min && source <= max) return source
      } else {
        const { value, field } = read(source)
        if (typeof value === 'number' && 'min' in field && field.min >= min && field.max <= max) return value
      }
      throw Error(pack.id + ' requires a numeric value between ' + min + ' and ' + max + '.')
    }
    if (pack.script) {
      const compiled = validateScript(pack.script, pack)
      for (const action of compiled.actions) reserve(action)
      const settings = Object.fromEntries([...compiled.used].map((key) => [key, read(key).value]))
      scripts.push({ handlers: compiled.handlers, settings })
    }
    for (const t of pack.triggers ?? []) {
      reserve(t.on + '/' + t.effect)
      const active = typeof t.enabled === 'string' ? read(t.enabled).value : (t.enabled ?? true)
      if (typeof active !== 'boolean') throw Error('Use an on/off setting to enable a trigger.')
      if (t.on !== 'land' && t.minImpact !== undefined) throw Error('Only landings have an impact speed.')
      const common = {
        on: t.on,
        cooldown: numeric(t.cooldown, 1, 60),
        minImpact: numeric(t.minImpact ?? 0, 0, 40),
      }
      const { effect } = t
      const resolved: Effect =
        effect === 'pulse'
          ? { effect, radius: numeric(t.radius, 2, 24) }
          : effect === 'decoy' || effect === 'surge'
            ? { effect, duration: numeric(t.duration, 0.25, 6) }
            : { effect }
      if (active) result.push({ ...common, ...resolved })
    }
    for (const key of definitions.keys())
      if (!used.has(key)) throw Error('Unused setting ' + pack.id + '.' + key + '.')
  }
  return { triggers: result, scripts }
}
