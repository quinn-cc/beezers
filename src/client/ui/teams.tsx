import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Check, ChevronLeft, Pencil, Plus, X } from 'lucide-preact'
import { type TeamDesign, type Catalog, teamDesignSchema } from '../../shared/content.js'
import { defaultTeamName, designRules, roomCatalog } from '../../shared/teams.js'
import { paletteFor } from '../../shared/types.js'
import { ordered } from '../profile.js'
import './teams.css'

function ColorChip({ color }: { color: string }) {
  return <i class="team-chip" aria-hidden="true" style={{ backgroundColor: color }} />
}

type TeamsProps = {
  catalog: Catalog
  teams: TeamDesign[]
  limit: number
  edit: (i: number) => void
  change: (teams: TeamDesign[]) => void
}
export function TeamList({ catalog, teams, limit, edit, change }: TeamsProps) {
  const rules = designRules(catalog, teams)
  const pack = roomCatalog(catalog, rules)
  return (
    <section class="team-list">
      <div class="team-count">
        <b>Teams</b>
        <small>
          {teams.length} / {limit}
        </small>
      </div>
      {rules.teams.map((id, i) => {
        const t = pack.teams[id],
          p = paletteFor(pack, id)
        return (
          <div class="lineup-team" key={id}>
            <button type="button" class="edit-team" aria-label={'Edit ' + t.name} onClick={() => edit(i)}>
              <ColorChip color={p.body} />
              <div>
                <b>{t.name}</b>
                {t.name !== defaultTeamName(p) && <small>{p.name}</small>}
              </div>
              <Pencil size={15} />
            </button>
            <button
              type="button"
              class="remove-team"
              aria-label={'Remove ' + t.name}
              onClick={() => change(teams.filter((_, k) => k !== i))}
            >
              <X size={16} />
            </button>
          </div>
        )
      })}
      {teams.length < limit && (
        <button type="button" class="secondary compact make-team" onClick={() => edit(teams.length)}>
          <Plus size={18} />
          Create team
        </button>
      )}
      {teams.length < 2 && (
        <p class="small">
          {!teams.length ? 'Create at least two teams to start.' : 'Create one more team to start.'}
        </p>
      )}
      {teams.length > limit && (
        <p class="error-text">
          This map has {limit} bases. Remove {teams.length - limit}{' '}
          {teams.length - limit === 1 ? 'team' : 'teams'} or choose a larger map.
        </p>
      )}
    </section>
  )
}

export function TeamEditor({
  catalog,
  teams,
  index,
  done,
}: {
  catalog: Catalog
  teams: TeamDesign[]
  index: number
  done: (value?: TeamDesign) => void
}) {
  const current = teams[index]
  const choices = Array.from(
    new Map(
      ordered(catalog.teams).map((t) => {
        const p = catalog.palettes[t.palette]
        return [p.body.toLowerCase(), p] as const
      }),
    ).values(),
  )
  const others = teams.filter((_, i) => i !== index)
  const taken = new Set(others.map((choice) => catalog.palettes[choice.palette].body.toLowerCase()))
  const first = choices.find((p) => !taken.has(p.body.toLowerCase()))
  const [palette, setPalette] = useState(current?.palette ?? first?.id ?? choices[0].id)
  const [text, name] = useState(current?.name ?? '')
  const color = catalog.palettes[palette]
  const box = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    box.current?.closest('.pop-body')?.scrollTo(0, 0)
  }, [])
  const option: TeamDesign = { palette, ...(text.trim() ? { name: text.trim() } : {}) }
  let error = ''
  if (!teamDesignSchema.safeParse(option).success) error = 'Choose a name of up to 28 characters.'
  else
    try {
      roomCatalog(catalog, designRules(catalog, [...others, option]))
    } catch (e) {
      error = (e as Error).message
    }
  return (
    <form
      class="team-editor"
      ref={box}
      onSubmit={(e) => {
        e.preventDefault()
        if (!error) done(option)
      }}
    >
      <div class="team-heading">
        <button type="button" class="icon" aria-label="Back to room" onClick={() => done()}>
          <ChevronLeft size={18} />
        </button>
        <h3>{current ? 'Edit team' : 'Create team'}</h3>
      </div>
      <div class="team-fields">
        <div class="form-label">
          Team color
          <div class="swatches" role="group" aria-label="Team color">
            {choices.map((p) => {
              const busy = taken.has(p.body.toLowerCase())
              const active = p.id === palette
              return (
                <button
                  type="button"
                  aria-label={p.name}
                  aria-pressed={active}
                  key={p.id}
                  disabled={busy}
                  onClick={() => setPalette(p.id)}
                >
                  <ColorChip color={p.body} />
                  <span>{p.name}</span>
                  {active ? <Check size={18} /> : busy ? <small>Taken</small> : null}
                </button>
              )
            })}
          </div>
        </div>
        <label class="form-label">
          Team name{' '}
          <input
            type="text"
            aria-label="Team name"
            maxLength={28}
            autoComplete="off"
            value={text}
            placeholder={defaultTeamName(color)}
            onInput={(e) => name(e.currentTarget.value)}
          />
        </label>
        <div class="team-save">
          {error && (
            <span class="error-text" role="status">
              {error}
            </span>
          )}
          <button type="button" class="secondary compact" onClick={() => done()}>
            Cancel
          </button>
          <button class="primary compact" type="submit" disabled={!!error}>
            <Check size={18} />
            {current ? 'Save team' : 'Add team'}
          </button>
        </div>
      </div>
    </form>
  )
}
export function MatchChoices({
  catalog,
  ids,
  team,
  change,
}: {
  catalog: Catalog
  ids: string[]
  team: string
  change: (id: string) => void
}) {
  return (
    <div class="team-pick room-choices">
      {ids.map((id) => {
        const t = catalog.teams[id],
          paint = paletteFor(catalog, id)
        return (
          <button
            class={'team-option' + (team === id ? ' active' : '')}
            type="button"
            key={id}
            title={t.name}
            aria-label={t.name}
            aria-pressed={team === id}
            onClick={() => change(id)}
          >
            <ColorChip color={paint.body} />
            <span>
              <b>{t.name}</b>
              {t.name !== defaultTeamName(paint) && <small style={{ color: paint.hud }}>{paint.name}</small>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
