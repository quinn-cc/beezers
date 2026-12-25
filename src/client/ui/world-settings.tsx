import { tr } from '../i18n.js'
import { useState } from 'preact/hooks'
import { RotateCcw } from 'lucide-preact'
import { worldFields, type Catalog, type Flag, type Rules } from '../../shared/content.js'
import { editFlag, flagControls, flagOverrides, settingValue } from '../../shared/flag-settings.js'
import type { ModRecord, ModRef } from '../../shared/mods.js'
import { Switch } from './common.js'
import { FlagArt } from './flag-art.js'
import './world-settings.css'

type Field = keyof typeof worldFields
type NumberField = Exclude<Field, 'manualRestart' | 'inheritVertical'>
const labels: Record<NumberField, [string, string?]> = {
  gravity: ['Gravity', 'm/s²'],
  jump: ['Jump speed', 'm/s'],
  speed: ['Tank speed', 'm/s'],
  maxSlope: ['Maximum slope', '°'],
  turn: ['Turn speed', 'rad/s'],
  reverse: ['Reverse speed', '×'],
  acceleration: ['Acceleration', 'm/s²'],
  turnAcceleration: ['Turn acceleration', 'rad/s²'],
  dashCooldown: ['Dash cooldown', 's'],
  carrySpeed: ['Flag carrier speed', '×'],
  health: ['Tank health'],
  protection: ['Spawn protection', 's'],
  respawn: ['Respawn delay', 's'],
  shotSpeed: ['Shot speed', 'm/s'],
  shotRange: ['Shot range', 'm'],
  shotRadius: ['Shot radius', 'm'],
  slots: ['Shot slots'],
  reload: ['Reload time', 's'],
  returnTime: ['Flag return time', 's'],
}
const fields = Object.keys(labels) as NumberField[]
const respawn = 'Press to respawn'
const vertical = 'Shots inherit vertical speed'
const flagName = (flag: Flag, mods: ModRecord[]) => {
  const mod = mods.find((m) => m.pack.flags?.some((f) => f.id === flag.id))
  return mod ? mod.info.name + ' · ' + flag.name : tr(flag.name)
}
const format = (v: number | boolean, unit = '') =>
  typeof v === 'boolean' ? (v ? tr('On') : tr('Off')) : Number(v.toPrecision(6)) + (unit ? ' ' + unit : '')

export function extraSettings(r: Rules, catalog: Catalog, packs: ModRef[]) {
  const result: string[][] = []
  for (const key of fields) {
    const value = r.world?.[key]
    if (key !== 'gravity' && value !== undefined)
      result.push([tr(labels[key][0]), format(value, labels[key][1])])
  }
  if (r.world?.manualRestart !== undefined) result.push([tr(respawn), format(r.world.manualRestart)])
  if (r.world?.inheritVertical !== undefined) result.push([tr(vertical), format(r.world.inheritVertical)])
  for (const [id, patch] of Object.entries(r.flagSettings ?? {})) {
    const name = tr(catalog.flags[id]?.name ?? id)
    for (const control of flagOverrides(patch))
      result.push([name + ' · ' + tr(control.label), format(control.value, control.unit)])
  }
  for (const pack of packs)
    for (const s of pack.settings ?? [])
      result.push([
        pack.name + ' · ' + s.label,
        format(r.modSettings?.[pack.id]?.[s.id] ?? s.default, 'unit' in s ? s.unit : undefined),
      ])
  return result
}

function Numeric({
  label,
  unit,
  min,
  max,
  integer,
  value,
  change,
  prefix,
}: {
  label: string
  prefix?: string
  unit?: string
  min: number
  max: number
  integer?: boolean
  value: number
  change: (n: number) => void
}) {
  // Preserve intermediate decimal input. Only send in-range numbers to
  // the room model and restore the last valid value on an incomplete edit.
  const [draft, edit] = useState<string>()
  const displayed = Number(value.toPrecision(6))
  return (
    <label class="form-label">
      <span>
        {label} {unit && <small>({unit})</small>}
      </span>
      <input
        type="number"
        aria-label={prefix ? prefix + ' · ' + label : label}
        required
        min={min}
        max={max}
        step={integer ? 1 : 'any'}
        inputMode={integer ? 'numeric' : 'decimal'}
        value={draft ?? (displayed < min || displayed > max ? value : displayed)}
        onInput={({ currentTarget: input }) => {
          edit(input.value)
          if (input.validity.valid) change(input.valueAsNumber)
        }}
        onBlur={() => edit(undefined)}
      />
      <small>
        {min}–{max}
        {unit ? ' ' + unit : ''}
      </small>
    </label>
  )
}

function Reset({ label, reset }: { label: string; reset: () => void }) {
  return (
    <button class="secondary compact" type="button" aria-label={tr('Reset ') + label} onClick={reset}>
      <RotateCcw size={15} /> {tr('Reset')}
    </button>
  )
}

type EditorProps = {
  catalog: Catalog
  rules: Rules
  mods: ModRecord[]
  change: (patch: Partial<Rules>) => void
}

function FlagEditor({ catalog, rules, mods, change }: EditorProps) {
  const [selected, choose] = useState('shield')
  const flags = Object.values(catalog.flags).sort((a, b) => a.name.localeCompare(b.name))
  const flag = catalog.flags[selected] ?? flags[0]
  const image = catalog.art?.[flag.id]
  const name = flagName(flag, mods)
  const edits = rules.flagSettings ?? {}
  const patch = edits[flag.id]
  function update(next?: typeof patch) {
    const overrides = { ...edits }
    if (next && Object.keys(next).length) overrides[flag.id] = next
    else delete overrides[flag.id]
    change({ flagSettings: Object.keys(overrides).length ? overrides : undefined })
  }
  return (
    <details class="world-editor flag-editor">
      <summary>
        {tr('Flag settings')}{' '}
        <span>
          {Object.keys(edits).length
            ? tr('{count} changed', { count: Object.keys(edits).length })
            : tr('Defaults')}
        </span>
      </summary>
      <div class="world-heading">
        <label class="form-label">
          <span>
            {tr('Power flag')} {image && <FlagArt image={image} />}
          </span>
          <select
            aria-label={tr('Power flag')}
            value={flag.id}
            onChange={(e) => choose(e.currentTarget.value)}
          >
            {flags.map((f) => (
              <option key={f.id} value={f.id}>
                {flagName(f, mods)} ({f.code}){edits[f.id] ? ' · ' + tr('edited') : ''}
              </option>
            ))}
          </select>
        </label>
        <Reset label={name} reset={() => update()} />
      </div>
      <p class="small">
        {rules.flags === 'none' ? tr('Power flags are off in this world. ') : ''}
        {tr('Time and shot limits of zero are unlimited.')}
      </p>
      <div class="world-fields" key={flag.id}>
        {flagControls(flag).map((field) => {
          const key = (field.group ?? '') + '.' + field.key
          const value = settingValue(patch, field)
          const apply = (v: number | boolean) => update(editFlag(patch, field, v))
          return 'min' in field ? (
            <Numeric
              prefix={name}
              {...field}
              label={tr(field.label)}
              key={key}
              value={Number(value)}
              change={apply}
            />
          ) : (
            <div class="form-label" key={key}>
              {tr(field.label)}
              <Switch label={name + ' · ' + tr(field.label)} on={!!value} toggle={apply} />
            </div>
          )
        })}
      </div>
    </details>
  )
}

export function WorldSettings({ catalog, rules, mods, change }: EditorProps) {
  const { world, modSettings } = rules
  const defaults = { ...catalog.physics, gravity: catalog.maps[rules.map].gravity }
  function setWorld(key: Field, value: number | boolean) {
    const next = { ...world, [key]: value }
    if (value === defaults[key]) delete next[key]
    change({ world: Object.keys(next).length ? next : undefined })
  }
  function setMod(id: string, values?: Record<string, number | boolean>) {
    const next = { ...modSettings }
    if (values && Object.keys(values).length) next[id] = values
    else delete next[id]
    change({ modSettings: Object.keys(next).length ? next : undefined })
  }
  return (
    <>
      <details class="world-editor">
        <summary>
          {tr('World settings')} <span>{format(world?.gravity ?? defaults.gravity, 'm/s²')}</span>
        </summary>
        <div class="world-heading">
          <p class="small">
            {tr('Zero acceleration gives instant control. Zero dash cooldown disables dashing.')}
          </p>
          <Reset label={tr('world settings')} reset={() => change({ world: undefined })} />
        </div>
        <div class="world-fields">
          {fields.map((key) => {
            const schema = worldFields[key]
            const [label, unit] = labels[key]
            return (
              <Numeric
                key={key}
                label={tr(label)}
                unit={unit}
                min={schema.minValue!}
                max={schema.maxValue!}
                integer={schema.isInt}
                value={world?.[key] ?? defaults[key]}
                change={(value) => setWorld(key, value)}
              />
            )
          })}
        </div>
        <div class="world-heading">
          <b>{tr(respawn)}</b>
          <Switch
            label={tr(respawn)}
            on={world?.manualRestart ?? defaults.manualRestart}
            toggle={(value) => setWorld('manualRestart', value)}
          />
        </div>
        <div class="world-heading">
          <b>{tr(vertical)}</b>
          <Switch
            label={tr(vertical)}
            on={world?.inheritVertical ?? defaults.inheritVertical}
            toggle={(value) => setWorld('inheritVertical', value)}
          />
        </div>
      </details>
      <FlagEditor catalog={catalog} rules={rules} mods={mods} change={change} />
      {mods.map(({ pack }) => {
        if (!pack.settings?.length) return null
        const values = modSettings?.[pack.id]
        const name = pack.name + ' settings'
        return (
          <details key={pack.id} class="world-editor" data-pack={pack.id}>
            <summary>{name}</summary>
            <div class="world-heading">
              <p class="small">{pack.description}</p>
              <Reset label={name} reset={() => setMod(pack.id)} />
            </div>
            <div class="world-fields">
              {pack.settings.map((s) => {
                const value = values?.[s.id] ?? s.default
                function update(value: number | boolean) {
                  const next = { ...values, [s.id]: value }
                  if (value === s.default) delete next[s.id]
                  setMod(pack.id, next)
                }
                return 'min' in s ? (
                  <Numeric
                    key={s.id}
                    prefix={pack.name}
                    label={s.label}
                    unit={s.unit}
                    min={s.min}
                    max={s.max}
                    value={Number(value)}
                    change={update}
                  />
                ) : (
                  <div class="form-label" key={s.id}>
                    {s.label}
                    <Switch label={pack.name + ' · ' + s.label} on={!!value} toggle={update} />
                  </div>
                )
              })}
            </div>
          </details>
        )
      })}
    </>
  )
}
