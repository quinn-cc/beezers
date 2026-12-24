// Offline match harness. Each release must use its own perception, encoder
// and network as a unit. Both drivers use the same authoritative game.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Bots } from '../../src/server/bots.js'
import type { Match } from '../../src/server/match.js'
import { policies } from '../../src/server/network.js'
import { neuralRunner, runnerInput } from './runner.js'
import trained from '../../src/server/models/duelist.json' with { type: 'json' }
import { channels, type Policy } from '../../src/server/policy.js'
import type { Mode } from '../../src/shared/content.js'

interface Entrant {
  name: string
  select?: (mode: Mode) => Policy
  previous?: boolean
}
export async function players(names: string[], legacy: string, blindTrails = false) {
  const past = names.some((n) => n === 'previous' || n === 'previous-neural')
  if (past && !legacy) throw Error('Specify --previous <exported previous source tree>')
  const url = (file: string) => pathToFileURL(resolve(legacy, 'src/server', file)).href
  const old = past ? ((await import(url('bots.ts'))).Bots as typeof Bots) : undefined
  const oldPolicy = names.includes('previous-neural')
    ? (await import(url('network.ts'))).policies(
        JSON.parse(readFileSync(resolve(legacy, 'src/server/models/duelist.json'), 'utf8')),
      )
    : undefined

  const drivers = names.map((name, i): Entrant => {
    if (name === 'previous' || name === 'previous-neural')
      return { name, previous: true, select: name === 'previous-neural' ? oldPolicy : undefined }
    if (name === 'ace' || name === 'scripted') return { name }
    if (name === 'neural' || name === 'neural-runner') return { name, select: policies(trained) }
    if (name === 'ablation')
      return { name, select: () => ({ act: () => ({ turn: 0, drive: 0, fire: false, jump: false }) }) }
    const file = readFileSync(name)
    const id = createHash('sha256').update(file).digest('hex')
    const select = policies(JSON.parse(file.toString()))
    if (!blindTrails || i !== 0) return { name: id, select }
    // A controlled intervention on just the candidate's network inputs.
    // Keep the same physical engine, steering assistance and aim inputs.
    return {
      name: id + '-blind-trails',
      select(mode) {
        const { act } = select(mode)
        return {
          act(input) {
            const masked = input.slice()
            masked.fill(0, channels.indexOf('incoming'), channels.indexOf('protection'))
            masked.fill(0, channels.indexOf('impactTime'), channels.indexOf('laneTime') + 1)
            return act(masked)
          },
        }
      },
    }
  })
  if (blindTrails && (!drivers[0].select || drivers[0].previous || names[0] === 'ablation'))
    throw Error('--blind-trails requires a current candidate model')
  function attach(game: Match) {
    const before = old && new old(game)
    const previous = new Set<string>()
    if (before) {
      const report = game.bots.announcement.bind(game.bots)
      game.bots.announcement = (p, id) => (previous.has(p.id) ? before.announcement?.(p, id) : report(p, id))
      const remove = game.bots.remove.bind(game.bots)
      game.bots.remove = (id) => (previous.has(id) ? before.remove?.(id) : remove(id))
      const current = game.bots.think.bind(game.bots)
      game.bots.think = (p) => (previous.has(p.id) ? before.think(p) : current(p))
    }
    return (id: string, index: number, observe: Policy['observe']) => {
      if (names[index] === 'neural-runner') {
        const p = game.player(id)
        if (p)
          game.bots.setRunnerPolicy(p.team, {
            predict: (...bid) => neuralRunner.predict(runnerInput(...bid)),
          })
      }
      const { previous: archived, select } = drivers[index]
      if (archived) previous.add(id)
      if (archived && !select && !before?.setPolicy) return
      const host = archived ? before! : game.bots
      host.setPolicy(id, { act: select?.(game.rules.mode).act, observe })
    }
  }
  return { drivers, attach }
}
