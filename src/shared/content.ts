import { installedWorld } from './installed-worlds.js'
import { armingDelay, areaLife } from './shots.js'
import { cueIds } from './samples.js'
import { defaultMaxSlope } from './slopes.js'
import { z } from 'zod'
import type { Extension } from './mod-effects.js'
import type { modSoundEvents } from './mod-audio.js'

// Browser windows and practice workers run under a strict script policy.
// Skip Zod's dynamic compilation probe before constructing the first schema.
if (typeof self !== 'undefined') z.config({ jitless: true })

// Blueprints are data. Mod scripts are parsed into a closed set of gameplay actions.
export const id = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const title = z.string().trim().min(1).max(36)
const short = z.string().trim().min(1).max(150)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const coord = z.number().min(-500).max(500)
const point = z.tuple([coord, coord])
const vec = z.tuple([coord, coord, coord])
const scalar = z.number().min(0.05).max(5)
const paint = z.union([
  color,
  z.enum(['body', 'deep', 'light', 'rubber', 'ink', 'steel', 'gold', 'cream', 'glass', 'lamp', 'glow']),
])

export const paletteSchema = z.strictObject({
  id,
  name: title,
  body: color,
  deep: color,
  light: color,
  hud: color,
})
export const teamDesignSchema = z.strictObject({
  palette: id,
  name: z
    .string()
    .trim()
    .max(28)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u)
    .optional(),
})
export type TeamDesign = z.infer<typeof teamDesignSchema>
export const teamSchema = z.strictObject({
  id,
  name: title,
  palette: id,
  symbol: z.enum(['star', 'bolt', 'moon', 'leaf', 'heart', 'sun', 'wings', 'diamond', 'circle', 'crown']),
  order: z.int().min(0).max(99),
  code: z
    .string()
    .regex(/^[A-Z0-9]{1,3}$/)
    .optional(),
})

export const partSchema = z
  .strictObject({
    name: title.optional(),
    shape: z.enum([
      'box',
      'round',
      'oval',
      'drum',
      'hoop',
      'wing',
      'tracks',
      'badge',
      'flag-plate',
      'number',
      'vent',
      'stripe',
      'light',
      'eyes',
      'mast',
      'loft',
      'lathe',
      'extrude',
    ]),
    assembly: id.optional(),
    numbered: z.boolean().optional(),
    mount: z.enum(['hull', 'turret', 'nose']).default('hull'),
    at: vec,
    size: z.tuple([z.number().min(0.012).max(8), z.number().min(0.012).max(8), z.number().min(0.012).max(8)]),
    rotate: vec.default([0, 0, 0]),
    mirror: z.boolean().default(false),
    paint,
    radius: z.number().min(0).max(2).optional(),
    sections: z
      .array(
        z.tuple([
          z.number().min(-0.5).max(0.5),
          z.number().positive().max(1),
          z.number().positive().max(1),
          z.number().min(-0.45).max(0.45),
          z.number().min(0.01).max(0.46),
        ]),
      )
      .min(2)
      .max(12)
      .optional(),
    profile: z
      .array(z.tuple([z.number().min(-0.5).max(0.5), z.number().min(-0.5).max(0.5)]))
      .min(3)
      .max(96)
      .optional(),
    spin: z
      .strictObject({ axis: z.enum(['x', 'y', 'z']), degreesPerSecond: z.number().min(-1080).max(1080) })
      .optional(),
    detail: z.boolean().default(false),
  })
  .superRefine((part, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message })
    if (
      part.shape === 'tracks' &&
      (part.size[0] <= 0.08 || part.size[1] < 0.24 || part.size[2] <= part.size[1])
    )
      error('Tracks need positive tread width and a length greater than their height.')
    if (part.numbered !== undefined && part.shape !== 'flag-plate')
      error('Numbering belongs on a flag plate.')
    if (
      part.spin &&
      ['tracks', 'mast', 'eyes', 'stripe', 'badge', 'number', 'flag-plate'].includes(part.shape)
    )
      error('Choose a solid shape for a spinning part.')
    if (part.shape === 'loft') {
      if (!part.sections) error('A loft needs a stack of sections.')
      else if (part.sections.some(([height], i, a) => i > 0 && height <= a[i - 1][0]))
        error('Loft sections must progress from bottom to top.')
    } else if (part.sections) error('Sections belong on loft parts.')
    const custom = part.shape === 'lathe' || part.shape === 'extrude'
    if (custom && !part.profile) error('Custom geometry needs a profile.')
    if (!custom && part.profile) error('Profiles belong on lathe and extrude parts.')
    const points = part.profile
    if (points) {
      const unique = new Set(points.map((q) => q.join(',')))
      if (unique.size !== points.length) error('Use distinct profile points. Extrusions close automatically.')
      if (part.shape === 'lathe' && (points.some(([r]) => r < 0) || !points.some(([r]) => r > 0)))
        error('A lathe needs nonnegative radii and at least one positive radius.')
      if (part.shape === 'extrude') {
        const area = points.reduce((sum, [x, y], i) => {
          const next = points[(i + 1) % points.length]
          return sum + x * next[1] - y * next[0]
        }, 0)
        if (Math.abs(area) < 0.0001) error('A profile must enclose an area.')
      }
    }
  })

export const modelSchema = z.strictObject({
  id,
  name: title,
  number: z.string().regex(/^\d\d$/),
  summary: short,
  order: z.int().min(0).max(99),
  emitter: vec.optional(),
  headlights: vec.optional(),
  parts: z.array(partSchema).min(1).max(100),
})

// An accessory is a small rigid group of ordinary tank parts. Its pivot and
// motion affect presentation only. The simulation never reads these fields.
const socket = z.enum(['hull', 'turret', 'nose', 'emitter', 'tread'])
const jet = z.strictObject({
  at: vec,
  color,
  radius: z.number().min(0.03).max(0.75),
  length: z.number().min(0.05).max(2.5),
})
const attachmentPart = partSchema.superRefine((p, ctx) => {
  if (p.spin || ['mast', 'tracks', 'eyes', 'badge', 'number', 'stripe'].includes(p.shape))
    ctx.addIssue({
      code: 'custom',
      message: 'Use a solid shape or light. Animate the attachment as a group.',
    })
})
const moduleSchema = z.strictObject({
  id,
  anchor: socket.default('hull'),
  pivot: vec.default([0, 0, 0]),
  rotate: vec.default([0, 0, 0]),
  motion: z
    .strictObject({
      source: z.enum(['travel', 'speed', 'steering', 'air', 'recoil', 'time', 'fire']),
      axis: z.enum(['x', 'y', 'z']),
      degrees: z.number().min(-1080).max(1080),
    })
    .optional(),
  jets: z.array(jet).max(6).optional(),
  parts: z.array(attachmentPart).min(1).max(48),
})
export const appearanceSchema = z
  .strictObject({
    flightOnly: z.boolean().optional(),
    model: id.optional(),
    hideNose: z.boolean().default(false),
    hideTurret: z.boolean().default(false),
    hideHull: z.boolean().default(false),
    headlights: vec.optional(),
    emitter: vec.optional(),
    height: z.number().min(0.25).max(1.6).optional(),
    transition: z.number().min(0).max(1.2).default(0),
    treads: z
      .strictObject({
        roll: z.number().min(-110).max(110),
        spread: z.number().min(-0.4).max(1.6).default(0),
        lift: z.number().min(0).max(1.6).default(0),
      })
      .optional(),
    modules: z.array(moduleSchema).max(8).default([]),
  })
  .superRefine(({ model, modules, hideNose, hideTurret, hideHull, height, treads, headlights }, ctx) => {
    if (
      !model &&
      !modules.length &&
      !hideNose &&
      !hideHull &&
      !hideTurret &&
      !height &&
      !treads &&
      !headlights
    )
      ctx.addIssue({ code: 'custom', message: 'Choose a visible change to the model or add an attachment.' })
    for (const [index, m] of modules.entries()) {
      if (m.jets?.length && m.anchor !== 'tread')
        ctx.addIssue({
          code: 'custom',
          path: ['modules', index, 'jets'],
          message: 'Mount downward jets on a tread.',
        })
    }
    if (new Set(modules.map((item) => item.id)).size !== modules.length)
      ctx.addIssue({ code: 'custom', message: 'Choose unique attachment IDs.' })
    if (modules.reduce((n, m) => n + m.parts.length, 0) > 72)
      ctx.addIssue({ code: 'custom', message: 'A flag may add at most 72 parts.' })
  })
export type Appearance = z.infer<typeof appearanceSchema>
export type Attachment = Appearance['modules'][number]

export const flightSchema = z.strictObject({
  speed: scalar.optional(),
  turn: scalar.optional(),
  accel: scalar.optional(),
  traction: scalar.optional(),
  gravity: scalar.optional(),
  lift: z.number().min(0).max(2.5).optional(),
  air: z.number().min(0).max(1).optional(),
  jumps: z.int().min(0).max(3).optional(),
  dashRate: scalar.optional(),
  dashPower: scalar.optional(),
  bounce: z.boolean().optional(),
  invert: z.boolean().optional(),
  lock: z.enum(['forward', 'reverse', 'left', 'right']).optional(),
  phaseDash: z.boolean().optional(),
  traverse: z.enum(['forward', 'gate']).optional(),
  bury: z.number().min(0.15).max(1.25).optional(),
  burrowSpeed: scalar.optional(),
  burrowTurn: scalar.optional(),
  agility: z.boolean().optional(),
  agilityDuration: z.number().min(0.05).max(5).optional(),
  agilitySpeed: scalar.optional(),
  size: z.number().min(0.35).max(1.6).optional(),
  height: z.number().min(0.35).max(1.6).optional(),
  width: z.number().min(0.001).max(1.35).optional(),
  hitShape: z.enum(['sphere', 'blade']).optional(),
})

// Rendering and sound are orthogonal to flight, impacts and team identity.
// A pack can reuse a look without inheriting the corresponding behavior.
export const shotStyleSchema = z.strictObject({
  body: z.enum(['orb', 'flare', 'filament']).optional(),
  core: z.enum(['hot', 'hollow', 'tracer', 'soft']).optional(),
  refraction: z.number().min(0).max(1).optional(),
  flash: z.number().min(0).max(3).optional(),
  tint: z.union([color, z.enum(['team', 'flag', 'paint'])]).optional(),
  width: z.number().min(0.2).max(3).optional(),
  trail: z.number().min(0).max(12).optional(),
  smoke: z.boolean().optional(),
  shell: z.enum(['missile']).optional(),
  facets: z.int().min(3).max(18).optional(),
  sparks: z.int().min(0).max(160).optional(),
  entryShimmer: z.boolean().optional(),
  brightness: z.number().min(0.15).max(3).optional(),
  seconds: z.number().min(0.055).max(1.5).optional(),
})
const cue = z.enum(cueIds)
export const audioSchema = z.strictObject({
  fire: cue.optional(),
  jump: cue.optional(),
  bounce: cue.optional(),
  impact: cue.optional(),
  pickup: cue.optional(),
  sink: cue.optional(),
  warp: cue.optional(),
  zoneHum: cue.optional(),
  cover: z.strictObject({ cut: cue, exit: cue, loop: cue }).optional(),
})
export const defeatSchema = z.enum(['blast', 'incinerate', 'fracture', 'melt', 'mushroom'])
export type Defeat = z.infer<typeof defeatSchema>
const shotSlots = z.int().min(1).max(12)
export const shotSchema = z.strictObject({
  slots: shotSlots.optional(),
  interval: z.number().min(0).max(5).optional(),
  defeat: defeatSchema.optional(),
  teamCascade: z.boolean().optional(),
  transferPoints: z.int().min(1).max(100).optional(),
  wagerPoints: z.int().min(1).max(100).optional(),
  cascadeRadius: z.number().min(1).max(80).optional(),
  inheritVertical: z.boolean().optional(),
  crossZone: z.boolean().optional(),
  visual: shotStyleSchema.optional(),
  passCloaked: z.boolean().optional(),
  allowFriendlyTransfer: z.boolean().optional(),
  recovery: z.number().min(0).max(8).optional(),
  kind: z.enum(['bolt', 'beam', 'wave', 'pod']).optional(),
  speed: z.number().min(0.05).max(1000).optional(),
  range: z.number().min(0.05).max(100).optional(),
  cooldown: z.number().min(0.06).max(8).optional(),
  damage: z.int().min(0).max(4).optional(),
  count: z.int().min(1).max(7).optional(),
  spread: z.number().min(0).max(360).optional(),
  bounces: z.int().min(-1).optional(),
  reflectionLimit: z.int().min(-1).optional(),
  through: z.boolean().optional(),
  pierce: z.boolean().optional(),
  seek: z.number().min(0).max(8).optional(),
  startRadius: z.number().min(0).max(80).optional(),
  radius: z.number().min(0.1).max(80).optional(),
  areaLife: z.number().min(0.075).max(15).optional(),
  armingDelay: z.number().min(0).max(12).optional(),
  repeat: z.boolean().optional(),
  effect: z.enum(['slow', 'swap', 'steal', 'drain', 'push', 'jam', 'mark']).optional(),
  silent: z.boolean().optional(),
  cloaked: z.boolean().optional(),
  automatic: z.boolean().optional(),
})

const chassisSchema = z.strictObject({
  shield: z.int().min(0).max(4).optional(),
  returnHit: z.literal('flagCarrier').optional(),
  repair: z.number().min(1).max(30).optional(),
  ramDefeat: defeatSchema.optional(),
  blank: z.literal(true).optional(),
  ram: z.int().min(1).max(4).optional(),
  onPickup: z.enum(['repair', 'recharge', 'cleanse', 'surge']).optional(),
  onLand: z.enum(['pulse', 'boost', 'repair']).optional(),
  onDash: z.enum(['echo', 'mine', 'pulse', 'heal']).optional(),
  onHit: z.enum(['boost', 'pulse', 'vanish']).optional(),
})
const sightSchema = z.strictObject({
  radar: z.enum(['off', 'long', 'echo', 'fog']).optional(),
  reveal: z.boolean().optional(),
  identify: z.boolean().optional(),
  cloak: z.enum(['still', 'fast', 'air', 'always']).optional(),
  disguise: z.boolean().optional(),
  radarDisguise: z.boolean().optional(),
  noBlip: z.boolean().optional(),
  fov: z.number().min(40).max(115).optional(),
  haze: z.boolean().optional(),
  coverDistortion: z.boolean().optional(),
  colorWash: z.boolean().optional(),
})

const useSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lock'), description: title.optional() }),
  z.strictObject({ kind: z.literal('descend'), description: title.optional() }),
  z.strictObject({
    kind: z.literal('door'),
    description: title.optional(),
    activeDescription: title.optional(),
    speedScale: z.number().min(0.1).max(5).optional(),
    speed: z.number().min(5).max(750).optional(),
    range: z.number().min(5).max(4000).optional(),
    inheritVertical: z.boolean().optional(),
    through: z.boolean().optional(),
    hitZoned: z.boolean().optional(),
    radius: z.number().min(0.25).max(3).optional(),
    glow: z.number().min(0).max(2).optional(),
  }),
])
export const flagSchema = z
  .strictObject({
    id,
    name: title,
    code: z.string().regex(/^[A-Z0-9]{1,3}$/),
    description: short,
    color,
    family: z.enum(['drive', 'shot', 'guard', 'signal', 'squall']),
    duration: z.number().min(0).max(120).default(0),
    sticky: z.boolean().default(false),
    charges: z.int().min(1).max(40).optional(),
    release: z
      .strictObject({
        height: z.number().min(0.25).max(60).optional(),
        grabs: z.int().min(1).max(100).optional(),
      })
      .optional(),
    practice: z
      .strictObject({
        turn: z.number().min(-180).max(180).default(0),
        distance: z.number().min(8).max(150).default(30),
        hold: z.number().min(0).max(30).default(8),
        carry: id.optional(),
        neighbors: z.int().min(0).max(5).optional(),
      })
      .optional(),
    appearance: appearanceSchema.optional(),
    use: useSchema.optional(),
    motion: flightSchema.default({}),
    shot: shotSchema.default({}),
    audio: audioSchema.optional(),
    chassis: chassisSchema.default({}),
    sight: sightSchema.default({}),
  })
  .superRefine((flag, ctx) => {
    if (flag.chassis.ramDefeat && !flag.chassis.ram)
      ctx.addIssue({
        code: 'custom',
        path: ['chassis', 'ramDefeat'],
        message: 'A contact effect requires ram damage.',
      })
    const m = flag.shot
    if (
      !flag.use &&
      !flag.appearance &&
      ![flag.motion, m, flag.chassis, flag.sight].some((x) => Object.keys(x).length)
    )
      ctx.addIssue({ code: 'custom', message: 'Add an effect to ' + flag.id })
    const error = (key: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: ['shot', key], message })
    if (m.allowFriendlyTransfer && (m.effect !== 'steal' || m.damage !== 0))
      error('allowFriendlyTransfer', 'Friendly transfers require a non-damaging transfer effect.')
    const kind = m.kind ?? 'bolt'
    if (m.startRadius !== undefined && (kind !== 'wave' || m.startRadius >= (m.radius ?? 12)))
      error('startRadius', 'An expanding wave must start within its final radius.')
    if (kind !== 'beam' && ((m.speed ?? 1) > 5 || (m.range ?? 1) > 5))
      error('range', 'Only instantaneous beams support multipliers above five.')
    if (m.reflectionLimit !== undefined && m.bounces !== undefined)
      error('reflectionLimit', 'Choose either an explicit bounce count or a limit for rooms with ricochets.')
    if (flag.use?.kind === 'door' && flag.use.speed !== undefined && flag.use.speedScale !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['use', 'speedScale'],
        message: 'Choose either a fixed speed or a shot speed multiplier.',
      })
    if (flag.use?.kind === 'descend' && flag.motion.traverse !== 'forward')
      ctx.addIssue({
        code: 'custom',
        path: ['motion', 'traverse'],
        message: 'Dropping through a floor requires forward traversal.',
      })
    if (flag.use?.kind === 'lock' && !m.seek) error('seek', 'Target lock needs a steering rate.')
    if (m.teamCascade && m.cascadeRadius) error('cascadeRadius', 'Choose either team or proximity cascades.')
    if (m.wagerPoints && m.transferPoints)
      error('wagerPoints', 'Choose either a wager on each kill or a point transfer.')
    if (m.inheritVertical && kind !== 'bolt')
      error('inheritVertical', 'Only travelling shots can inherit vertical motion.')
    if (m.seek && kind !== 'bolt') error('seek', 'Only travelling shots can steer.')
    if (m.areaLife !== undefined && kind !== 'pod' && kind !== 'wave')
      error('areaLife', 'Only waves and pods have area lifetimes.')
    if (
      kind === 'pod'
        ? armingDelay(m) >= areaLife(m)
        : (kind !== 'bolt' || !m.seek) && m.armingDelay !== undefined
    )
      error(
        'armingDelay',
        'Only seeking bolts or pods support delayed hits. The arming delay must be shorter than the pod lifetime.',
      )
    const style = m.visual
    if (style) {
      if (
        kind !== 'bolt' &&
        (style.body || style.trail !== undefined || style.smoke !== undefined || style.sparks !== undefined)
      )
        error('visual', 'Bodies and trails apply to travelling shots.')
      if (kind !== 'beam' && (style.core || style.seconds !== undefined))
        error('visual', 'Core and persistence apply to beams.')
      if (kind !== 'beam' && kind !== 'bolt' && style.refraction !== undefined)
        error('visual', 'Refraction applies to beams and travelling shots.')
    }
    if (m.recovery !== undefined && m.effect !== 'steal')
      error('recovery', 'Recovery applies after a successful transfer.')
  })
export const styleSchema = z.strictObject({
  biome: z.enum(['coast', 'mesa', 'alpine', 'blossom']),
  architecture: z.enum(['viaduct', 'gothic']).optional(),
  night: z.boolean().optional(),
  dusk: z.boolean().optional(),
  panorama: z
    .strictObject({
      texture: id.optional(),
      heading: z.number().min(-360).max(360).optional(),
      horizon: z.number().min(0.22).max(0.57).optional(),
      verticalScale: z.number().min(0.7).max(2.3).optional(),
    })
    .optional(),
  sky: color,
  horizon: color,
  mist: color,
  cloud: color,
  cloudShade: color,
  cliff: color,
  grass: color,
  tile: color,
  lane: color,
  trim: color,
  paint: color,
  sun: color,
  sunAzimuth: z.number().min(-360).max(360).default(-26),
  sunElevation: z.number().min(10).max(80).default(26),
  sunIntensity: z.number().min(0.1).max(12).default(4.1),
  atmosphere: z.number().min(0).max(3).default(1),
  wetness: z.number().min(0).max(1).optional(),
})

const elevation = z.number().min(0).max(120)
const heading = z.number().min(-360).max(360)
const basePlatform = z.strictObject({
  floor: elevation,
  yaw: heading.optional(),
  size: z.tuple([z.number().min(4).max(160), z.number().min(4).max(160)]),
  spawn: z.strictObject({ at: point, floor: elevation, yaw: heading.optional() }).optional(),
})

const wallSign = z.strictObject({
  side: z.enum(['front', 'right', 'back', 'left']),
  offset: z.number().min(-180).max(180).default(0),
})
const sign = z.discriminatedUnion('kind', [
  wallSign.extend({ kind: z.literal('entrance'), width: z.number().min(5).max(60) }),
  wallSign.extend({ kind: z.enum(['left', 'right']) }),
])
export type WallSign = z.infer<typeof sign>
export const blockSchema = z.strictObject({
  at: point,
  size: z.tuple([z.number().min(1).max(360), z.number().min(1).max(360)]),
  height: z.number().min(0.3).max(120),
  kind: z.enum(['hangar', 'crate', 'barrier', 'rock', 'glass', 'ramp', 'tower', 'bridge']).default('barrier'),
  floor: elevation.default(0),
  yaw: z.number().min(-360).max(360).default(0),
  reflect: z.boolean().default(false),
  shootThrough: z.boolean().default(false),
  finish: z.enum(['crystal', 'slate']).optional(),
  blackout: z.boolean().optional(),
  signs: z.array(sign).max(8).optional(),
})
const padSchema = z.strictObject({
  at: point,
  kind: z.enum(['lift', 'sprint', 'wash', 'repair']),
  radius: z.number().min(1.2).max(8).default(2.5),
})
const face = z.enum(['front', 'back'])
const gateSchema = z.strictObject({
  at: point,
  yaw: heading,
  floor: elevation.optional(),
  halfWidth: z.number().min(2).max(35).optional(),
  height: z.number().min(3).max(60).optional(),
  entry: face.optional(),
  exit: face.optional(),
  // A one-way portal can also be an exit that routes back to its own face.
  loop: z.boolean().optional(),
  halfDepth: z.number().min(0.01).max(2).optional(),
})
const pickupSchema = z.strictObject({
  at: point,
  floor: elevation.optional(),
  pool: z.array(id).min(1).optional(),
  fixed: z.boolean().optional(),
  cooldown: z.number().min(1).max(60).default(8),
})

// A single point paints a pool. Consecutive points form a channel with
// rounded bends. All measurements are in the same units as the arena.
export const wetlandSchema = z.strictObject({
  kind: z.enum(['water', 'mud']),
  path: z.array(point).min(1).max(18),
  width: z.number().min(2).max(180),
  bank: z.number().min(0.6).max(16).default(4),
  variation: z.number().min(0).max(1).default(0.8),
})
export type Wetland = z.infer<typeof wetlandSchema>

export const mapSchema = z
  .strictObject({
    id,
    name: title,
    description: short,
    order: z.int().min(0).max(99),
    size: z.tuple([z.number().min(50).max(1000), z.number().min(50).max(1000)]),
    style: styleSchema,
    // A reference to geometry compiled into the clients and host. World
    // settings and downloaded maps cannot inject meshes or asset URLs.
    surface: z
      .string()
      .refine(
        (key): boolean => key === 'apocalypse' || !!installedWorld(key),
        'This world surface is not installed.',
      )
      .optional(),
    // Map plugins select built-in rules shared with prediction. Maps never
    // provide executable code.
    plugins: z
      .array(z.enum(['own-team-geno', 'duel-flags', 'capture-bonus', 'score-restore', 'double-flags']))
      .max(5)
      .optional(),
    bases: z.array(point).min(2).max(6), // first two are the primary pair
    basePlatforms: z.array(basePlatform).min(2).max(6).optional(),
    lineup: z.array(id).min(2).max(6).optional(),
    relay: point,
    beacons: z.array(point).min(1).max(6),
    blocks: z.array(blockSchema).max(256),
    wetlands: z.array(wetlandSchema).max(24).optional(),
    pickups: z.array(pickupSchema).max(256),
    balancedPickups: z.boolean().default(false),
    respawnSpread: z.union([z.number().min(0).max(120), z.literal('world')]).optional(),
    pads: z.array(padSchema).max(50).default([]),
    gates: z
      .array(z.tuple([gateSchema, gateSchema]))
      .max(8)
      .default([]),
    gravity: z.number().min(1).max(50).default(9.8),
  })
  .refine(
    (map) =>
      !!installedWorld(map.surface) ||
      (map.pickups.length <= 80 && !map.basePlatforms?.some((deck) => deck.size.some((n) => n > 80))),
    'Only installed imports support over 80 pickups or platforms wider than 80.',
  )

// A room may tune values on an installed flag. Its identity, ability type,
// media, geometry and scripts are never accepted as part of room settings.
export const flagFields = {
  motion: flightSchema.omit({ lock: true, traverse: true, hitShape: true }),
  shot: shotSchema.omit({ kind: true, visual: true, defeat: true, effect: true }),
  chassis: chassisSchema.pick({ shield: true, repair: true, ram: true }),
  sight: sightSchema.omit({ radar: true, cloak: true }),
  use: useSchema.options[2].omit({ kind: true, description: true, activeDescription: true }),
  release: flagSchema.shape.release.unwrap(),
}
const flagSettingsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  duration: flagSchema.shape.duration.unwrap().optional(),
  charges: z.int().min(0).max(40).optional(),
  motion: flagFields.motion.optional(),
  shot: flagFields.shot.optional(),
  chassis: flagFields.chassis.optional(),
  sight: flagFields.sight.optional(),
  use: flagFields.use.optional(),
  release: flagFields.release.optional(),
})
export type FlagSettings = z.infer<typeof flagSettingsSchema>

// The host, room editor and downloaded settings share the same bounds.
// Apply defaults only to the base config. Room overrides must stay sparse.
export const worldFields = {
  gravity: mapSchema.shape.gravity.unwrap(),
  speed: z.number().min(6).max(35),
  reverse: z.number().min(0).max(1),
  acceleration: z.number().min(0).max(250),
  turnAcceleration: z.number().min(0).max(20),
  turn: z.number().min(0.2).max(5),
  jump: z.number().min(5).max(24),
  dashCooldown: z.number().min(0).max(15),
  slots: shotSlots,
  manualRestart: z.boolean(),
  respawn: z.number().min(1).max(12),
  protection: z.number().min(0).max(8),
  shotSpeed: z.number().min(20).max(150),
  shotRadius: z.number().min(0.05).max(2),
  inheritVertical: z.boolean(),
  shotRange: z.number().min(10).max(800),
  reload: z.number().min(0.15).max(4),
  health: z.int().min(1).max(8),
  returnTime: z.number().min(3).max(60),
  carrySpeed: z.number().min(0.5).max(1.5),
  maxSlope: z
    .number()
    .min(0)
    .max(90)
    .describe('Maximum climb angle in degrees. Steeper slopes cause sliding.'),
}
const worldSchema = z.strictObject(worldFields)
const settingId = id.refine((s) => s !== 'constructor')
const modSettings = z.record(settingId, z.record(settingId, z.union([z.number(), z.boolean()])))
export const MAX_PLAYERS = 40
export const MAX_BOTS = 24
export const MODES = ['capture', 'relay', 'skirmish', 'solo', 'crown'] as const
export const rulesSchema = z.strictObject({
  map: id,
  mode: z.enum(MODES),
  teams: z.array(id).max(6).describe('Two to six base-owning teams. Empty in Free-for-All.'),
  rogues: z.boolean().optional().describe('Allow independent grey drivers. Always on in Free-for-All.'),
  captureWipe: z
    .boolean()
    .optional()
    .describe('Explode surviving defenders on a flag capture. Defaults to true.'),
  teamDesigns: z.array(teamDesignSchema).min(2).max(6).optional(),
  capacity: z.int().min(2).max(MAX_PLAYERS),
  maxPerTeam: z.int().min(1).max(MAX_PLAYERS).optional(),
  fill: z.int().min(0).max(MAX_BOTS),
  minutes: z.int().min(0).max(30).describe('Round length in minutes. Zero disables the time limit.'),
  goal: z.int().min(0).max(200).describe('Score limit. Zero disables the score limit.'),
  difficulty: z.enum(['rookie', 'pilot', 'ace', 'neural']),
  flags: z.enum(['all', 'boosts', 'none']),
  jump: z.boolean(),
  ricochet: z.boolean(),
  friendlyFire: z.boolean(),
  randomSpawn: z.boolean().default(true),
  world: worldSchema.partial().optional(),
  flagSettings: z.record(settingId, flagSettingsSchema).optional(),
  modSettings: modSettings.optional(),
})

export const configSchema = z.strictObject({
  version: z.literal(1),
  defaults: rulesSchema,
  limits: z.strictObject({
    rooms: z.int().min(1).max(128),
    clients: z.int().min(2).max(500),
    observers: z.int().min(0).max(20),
  }),
  physics: worldSchema.omit({ gravity: true }).extend({
    reverse: worldFields.reverse.default(0.5),
    acceleration: worldFields.acceleration.default(0),
    turnAcceleration: worldFields.turnAcceleration.default(0),
    shotRadius: worldFields.shotRadius.default(0.5),
    inheritVertical: worldFields.inheritVertical.default(false),
    dashCooldown: worldFields.dashCooldown.default(0),
    slots: worldFields.slots.default(3),
    manualRestart: worldFields.manualRestart.default(true),
    maxSlope: worldFields.maxSlope.default(defaultMaxSlope),
  }),
})
export type Mode = (typeof MODES)[number]
export type Rules = z.infer<typeof rulesSchema>
export type Physics = z.infer<typeof configSchema>['physics']
export type GameConfig = z.infer<typeof configSchema>
export type Flight = z.infer<typeof flightSchema> & { alsoForward?: true }
// These derived properties exist only in a live room. A mod cannot supply
// extra weapons or nested pairs in a flag blueprint.
export type Flag = z.infer<typeof flagSchema> & {
  motion: Flight
  components?: readonly [Flag, Flag]
  weapons?: readonly [Flag, Flag]
}
export type ShotMod = Flag['shot']
export type Part = z.infer<typeof partSchema>
export type Model = z.infer<typeof modelSchema>
export type Palette = z.infer<typeof paletteSchema>
export type Team = z.infer<typeof teamSchema>
export type Layout = z.infer<typeof mapSchema>
export type Block = z.infer<typeof blockSchema>
export type Point = [number, number]
export type Gate = z.infer<typeof gateSchema>
export type FlagSound = (typeof modSoundEvents)[number]
export type Catalog = {
  revision: string
  extensions?: Extension[]
  /** PNG data, scoped to newly introduced flag IDs by applyMods. */
  art?: Record<string, string>
  /** Canonical mono PCM16 WAV data for custom flags in verified packs. */
  sounds?: Record<string, Partial<Record<FlagSound, string>>>
  models: Record<string, Model>
  teams: Record<string, Team>
  palettes: Record<string, Palette>
  maps: Record<string, Layout>
  flags: Record<string, Flag>
  defaults: Rules
  physics: Physics
}
