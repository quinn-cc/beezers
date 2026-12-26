import { z } from 'zod'
import { modSelection } from '../shared/mods.js'
import { id, rulesSchema } from '../shared/content.js'
import { PROTOCOL, type ClientPacket } from '../shared/types.js'

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u)
const bool = z.boolean()
const axis = z.number().min(-1).max(1)
const viewPose = z.strictObject({
  x: z.number().min(-10000).max(10000),
  y: z.number().min(-10000).max(10000),
  z: z.number().min(-10000).max(10000),
  yaw: z
    .number()
    .min(-Math.PI - 0.00001)
    .max(Math.PI + 0.00001),
  pitch: z
    .number()
    .min(-Math.PI / 2)
    .max(Math.PI / 2),
})
export const codePattern = /^[A-Z2-9]{6}$/
export const packetSchema: z.ZodType<ClientPacket> = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('join'),
    version: z.literal(PROTOCOL),
    revision: z.string().regex(/^[a-f0-9]{16}$/),
    action: z.enum(['quick', 'public', 'create', 'join', 'watch', 'practice']),
    flag: id.optional(),
    lobby: bool.optional(),
    chooseTeam: bool.optional(),
    listed: bool.optional(),
    mods: modSelection.optional(),
    code: z.string().regex(codePattern).optional(),
    rules: rulesSchema.optional(),
    team: id,
    model: id,
    name: safeText(16),
  }),
  z.strictObject({
    op: z.literal('lobby'),
    action: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('watch') }),
      z.strictObject({ kind: z.literal('team'), team: id }),
      z.strictObject({ kind: z.literal('ready'), value: bool }),
      z.strictObject({ kind: z.literal('start') }),
      z.strictObject({ kind: z.literal('chat'), text: safeText(180) }),
      z.strictObject({ kind: z.literal('remove'), id }),
    ]),
  }),
  z.strictObject({
    op: z.literal('command'),
    line: safeText(500).refine((s) => s.startsWith('/')),
    team: bool.optional(),
    to: id.optional(),
  }),
  z.strictObject({ op: z.literal('refill') }),
  z.strictObject({ op: z.literal('headlights'), mode: z.enum(['auto', 'on', 'off']) }),
  z.strictObject({
    op: z.literal('input'),
    seq: z.int().min(1).max(2147483647),
    step: z.int().min(1).max(2147483647).optional(),
    pose: viewPose
      .extend({ placement: z.int().min(0).max(2147483647), seen: z.int().min(0).max(2147483647) })
      .optional(),
    launch: viewPose.optional(),
    drive: axis,
    turn: axis,
    fire: bool,
    jump: bool,
    dash: bool,
    drop: bool,
    pass: bool,
    use: bool.optional(),
    identify: bool.optional(),
    held: bool.optional(),
  }),
  z.strictObject({ op: z.literal('ping'), time: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER) }),
  z.strictObject({ op: z.literal('chat'), text: safeText(140), team: bool, to: id.optional() }),
])
