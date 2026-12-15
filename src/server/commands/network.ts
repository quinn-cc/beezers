import type { Client } from '../rooms.js'
import { requireValue, syntax } from '../../shared/commands.js'
import type { ServerAPI } from './pack.js'

const metrics = ['lag', 'jitter', 'packetloss'] as const
export const defaults = {
  idletime: 0,
  lagwarn: 0,
  lagdrop: 0,
  jitterwarn: 0,
  jitterdrop: 0,
  packetlosswarn: 0,
  packetlossdrop: 0,
}
type Limits = typeof defaults

export class Measurements {
  lastAction = performance.now()
  private sent = 0
  private seq = 0
  private average = 0
  private variance = 0
  private previous = -1
  private missed: boolean[] = []
  private warnings = { lag: 0, jitter: 0, packetloss: 0 }
  private warned = 0
  samples = 0
  get lag() {
    return this.average
  }
  get jitter() {
    return this.variance
  }
  get loss() {
    return (100 * this.missed.filter(Boolean).length) / Math.max(1, this.missed.length)
  }
  get idle() {
    return Math.max(0, (performance.now() - this.lastAction) * 0.001)
  }
  activity() {
    this.lastAction = performance.now()
  }
  ping(now: number) {
    if (this.sent) this.append(true)
    this.sent = now
    return String(++this.seq)
  }
  private append(missed: boolean) {
    this.missed.push(missed)
    if (this.missed.length > 40) this.missed.shift()
  }
  pong(token: string, now: number) {
    if (token !== String(this.seq) || !this.sent) return
    this.append(false)
    const dt = Math.max(0, now - this.sent)
    this.sent = 0
    this.average = this.samples ? this.average + 0.22 * (dt - this.average) : dt
    if (this.previous >= 0) this.variance += (Math.abs(dt - this.previous) - this.variance) * 0.25
    this.previous = dt
    this.samples++
  }
  display() {
    return this.samples
      ? Math.round(this.lag) +
          ' ms RTT · ' +
          this.jitter.toFixed(1) +
          ' ms jitter · ' +
          this.loss.toFixed(1) +
          '% missed replies'
      : 'Waiting for a timing sample'
  }
  inspect(limits: Limits, c: Client, now: number) {
    if (c.watch) return
    if (limits.idletime > 0 && this.idle > limits.idletime) return 'Idle time limit reached.'
    if (this.samples < 3 || this.warned > now) return
    const observed = { lag: this.lag, jitter: this.jitter, packetloss: this.loss }
    for (const k of metrics) {
      const threshold = limits[(k + 'warn') as keyof Limits],
        max = limits[(k + 'drop') as keyof Limits]
      if (!threshold || observed[k] <= threshold) {
        this.warnings[k] = 0
        continue
      }
      this.warned = now + 5000
      c.notice(['Network warning · ' + this.display()], 'error')
      if (++this.warnings[k] >= max && max > 0) return 'Network limit reached for ' + k + '.'
    }
  }
}
export function network(api: ServerAPI) {
  api.provide('threshold', ({ context: { control }, args, definition }) => {
    const key = definition.option as keyof Limits
    const unit =
      key === 'idletime'
        ? ' seconds'
        : key.endsWith('drop')
          ? ' warnings'
          : key === 'packetlosswarn'
            ? '%'
            : ' ms'
    const max = key === 'idletime' ? 86400 : unit === '%' ? 100 : 60000
    if (args.length) {
      const value = Number(args[0])
      requireValue(
        args.length === 1 &&
          Number.isFinite(value) &&
          value >= 0 &&
          value <= max &&
          (!key.endsWith('drop') || Number.isInteger(value)),
        syntax(definition),
      )
      control.limits[key] = value
    }
    return key + ' · ' + (control.limits[key] === 0 ? 'off' : control.limits[key] + unit)
  })
}
