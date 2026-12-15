import { z } from 'zod'
import { flagSchema, teamSchema, paletteSchema, type Flag, type Team, type Palette } from './content.js'

// Optional authoring API. The host loads the plain validated output as JSON.
// Layers never execute in the simulation. Only supplied keys replace prior values.
type Input = z.input<typeof flagSchema>
const sections = [
  'shot',
  'audio',
  'appearance',
  'motion',
  'sight',
  'chassis',
  'use',
  'practice',
  'release',
] as const
export type Traits = Pick<Input, (typeof sections)[number]>
export type FlagInfo = Omit<Input, keyof Traits>
const isSection = (key: string): key is keyof Traits => sections.some((name) => name === key)
export function defineFlag(info: FlagInfo, ...layers: Traits[]): Flag {
  const result: Input = { ...info }
  for (const layer of layers) {
    // Reject misspelled sections even for untyped clients.
    for (const key of Object.keys(layer)) {
      if (!isSection(key)) throw new Error('Unknown flag section ' + key)
      if (key === 'shot') {
        const { visual, ...shot } = layer.shot ?? {}
        result.shot = { ...result.shot, ...shot }
        if (visual) result.shot.visual = { ...result.shot.visual, ...visual }
      } else if (key === 'use') result.use = layer.use
      else Object.assign(result, { [key]: { ...result[key], ...layer[key] } })
    }
  }
  return flagSchema.parse(result)
}
export function defineTeam(team: Omit<Team, 'palette'>, paint: Palette) {
  const palette = paletteSchema.parse(paint)
  return { team: teamSchema.parse({ ...team, palette: palette.id }), palette }
}
