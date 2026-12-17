import { earLag, type Arrival } from './propagation.js'
import { CoverAudio, type Layer, type Direction } from './cover-audio.js'
import type { Flag } from '../shared/content.js'
import { BuildingBus } from './acoustics.js'
import { clamp } from '../shared/geometry.js'
import type { Prefs } from './profile.js'
import { type Cue, type Playback } from './cues.js'
import { Clips } from './clips.js'
import { flagBuffer, FlagSounds } from './flag-sounds.js'
import type { MenuCue } from './ui/menu-sounds.js'

type RoutedContext = AudioContext & { sinkId?: string; setSinkId?: (id: string) => Promise<void> }

export class Sound {
  readonly clips = new Clips()
  private ctx?: RoutedContext
  private flags = new FlagSounds((wav) => flagBuffer(this.ctx!, wav))
  private limiter?: DynamicsCompressorNode
  private world?: BuildingBus
  listen(space: number) {
    this.world?.listen(space)
  }
  private layers = new Map<Layer, (fade: boolean) => void>()
  private coverBus = new CoverAudio((name, part) => this.layer(name, part))
  cover(mix: NonNullable<Flag['audio']>['cover'], space: number, zone?: Direction['cue']) {
    const ready = this.enabled && this.master && !document.hidden && this.ctx?.state === 'running'
    this.coverBus.update(
      ready && mix && (this.clips.get(mix.loop) || !this.clips.scanning) ? mix : undefined,
      space,
      ready && zone && (this.clips.get(zone) || !this.clips.scanning) ? zone : undefined,
    )
  }
  private layer(name: Layer, part?: Direction) {
    const ctx = this.ctx,
      out = this.out
    this.layers.get(name)?.(true)
    this.layers.delete(name)
    if (!part || !ctx || !out) return
    const buffer = this.clips.get(part.cue)?.buffer
    if (!buffer || buffer.duration < 0.015) return
    const now = ctx.currentTime,
      source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      filter = ctx.createBiquadFilter()
    const loop = part.end > 0
    const rate = source.playbackRate
    const peak = part.gain
    filter.type = 'lowpass'
    filter.Q.value = -3.0103
    filter.frequency.value = Math.min(part.cutoff, ctx.sampleRate * 0.45)
    source.buffer = buffer
    rate.value = part.rate
    gain.gain.setValueAtTime(0, now)
    let offset = 0
    if (loop) {
      const exact = buffer.duration >= part.end
      offset = exact ? part.start : buffer.duration * 0.22
      source.loop = true
      source.loopStart = offset
      source.loopEnd = exact ? part.end : buffer.duration * 0.8
      gain.gain.linearRampToValueAtTime(peak, now + part.fade)
    } else {
      const seconds = Math.min(part.seconds, (buffer.duration * 2) / (part.rate + part.finish))
      rate.setValueAtTime(part.rate, now)
      rate.linearRampToValueAtTime(part.finish, now + seconds)
      gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.007, seconds * 0.2))
      gain.gain.setValueAtTime(peak, now + seconds - Math.min(part.fade, seconds * 0.6))
      gain.gain.linearRampToValueAtTime(0, now + seconds)
    }
    source.connect(filter).connect(gain).connect(out)
    const stop = (fade: boolean) => {
      const at = ctx.currentTime,
        span = fade ? (loop ? part.fade : 0.017) : 0
      if (span) {
        const v = gain.gain.value
        gain.gain.cancelScheduledValues(at)
        gain.gain.setValueAtTime(v, at)
        gain.gain.linearRampToValueAtTime(0, at + span)
      }
      source.stop(at + span + 0.001)
    }
    source.onended = () => {
      if (this.layers.get(name) === stop) this.layers.delete(name)
      source.disconnect()
      filter.disconnect()
      gain.disconnect()
    }
    this.layers.set(name, stop)
    source.start(now, offset)
    if (!loop) source.stop(now + part.seconds + 0.002)
  }
  private generation = 0
  private resuming?: Promise<void>
  private out?: GainNode
  private enabled = true
  private voices = new Map<AudioBufferSourceNode, () => void>()
  private last = new Map<Cue | 'burn' | AudioBuffer, number>()
  private master = 0.62
  get state() {
    if (!this.enabled || this.master === 0) return 'Muted'
    if (!this.ctx) return 'Waiting for audio'
    if (this.ctx.state !== 'running') return 'Audio paused'
    if (!this.clips.available) return this.clips.scanning ? 'Loading sounds' : 'No WAVs'
    return 'Playing'
  }
  get output() {
    return this.ctx?.sinkId ?? ''
  }
  get canRoute() {
    return Boolean(this.ctx?.setSinkId)
  }
  async route(id: string) {
    this.unlock()
    if (!this.ctx?.setSinkId) throw new Error('Choose an output in your system settings.')
    await this.ctx.setSinkId(id)
    this.resume()
  }
  // This tap is downstream of the master gain and compressor. No microphone,
  // recording device or loopback capture is needed.
  meter() {
    const ctx = this.ctx,
      output = this.limiter
    if (!output || !ctx) return
    const meter = ctx.createAnalyser()
    meter.fftSize = 2048
    output.connect(meter)
    const samples = new Float32Array(meter.fftSize)
    return {
      read() {
        if (ctx.state !== 'running') return 0
        meter.getFloatTimeDomainData(samples)
        let peak = 0
        for (const value of samples) peak = Math.max(peak, Math.abs(value))
        return peak
      },
      close() {
        output.disconnect(meter)
      },
    }
  }
  resume() {
    const ctx = this.ctx
    if (!ctx || this.resuming || ctx.state === 'running' || ctx.state === 'closed' || document.hidden) return
    const pending = ctx.resume().catch(() => {})
    this.resuming = pending
    void pending.then(() => {
      if (this.resuming === pending) this.resuming = undefined
    })
  }
  unlock() {
    if (!window.AudioContext) return
    if (this.ctx && this.ctx.state !== 'closed') {
      this.resume()
      return
    }
    let ctx
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' })
    } catch {
      return
    }
    this.voices.clear()
    this.last.clear()
    this.flags.clear()
    this.ctx = ctx
    this.resuming = undefined
    this.out = ctx.createGain()
    this.world = new BuildingBus(ctx, this.out)
    this.out.gain.value = this.enabled ? this.master : 0
    const limiter = ctx.createDynamicsCompressor()
    this.limiter = limiter
    limiter.threshold.value = -13
    limiter.ratio.value = 5
    limiter.attack.value = 0.002
    limiter.release.value = 0.19
    this.out.connect(limiter).connect(ctx.destination)
    this.resume()
    void this.clips.load(ctx)
  }
  apply(p: Prefs) {
    if (p.muted || p.volume === 0) this.coverBus.reset()
    this.enabled = !p.muted
    this.master = clamp(p.volume, 0, 1)
    if (this.ctx && this.out)
      this.out.gain.setTargetAtTime(this.enabled ? this.master : 0, this.ctx.currentTime, 0.015)
  }
  headlight(on: boolean) {
    // A short mechanical transient from the existing landing clip.
    this.play('land', 0.74, 0, false, -1, on ? 1.95 : 1.55)
  }
  private play(
    key: Cue,
    volume = 1,
    pan = 0,
    wait = true,
    space = -1,
    rate = 1,
    rays?: Arrival[],
    sample?: string,
  ) {
    const ctx = this.ctx
    if (!ctx || !this.enabled || !this.master || !this.out || document.hidden || volume < 0.027) return
    const custom = this.flags.get(sample)
    const buffer = custom ?? this.clips.get(key)?.buffer
    if (!buffer) {
      // Never replay a backlog of game events after the first load.
      if (wait && volume >= 0.8 && this.clips.scanning) {
        const start = performance.now(),
          generation = this.generation
        void this.clips.loaded.then(() => {
          if (this.generation === generation && performance.now() - start < 330)
            this.play(key, volume, pan, false, space, rate, rays, sample)
        })
      }
      return
    }
    if (ctx.state !== 'running') {
      // The same press can wake Web Audio and produce a launch on this
      // frame. Keep that cue across the async resume, without playing stale
      // effects after a tab switch or an extended device interruption.
      if (wait && volume >= 0.8 && this.resuming) {
        const generation = this.generation,
          start = performance.now()
        void this.resuming.then(() => {
          if (this.ctx === ctx && generation === this.generation && performance.now() - start < 240)
            this.play(key, volume, pan, false, space, rate, rays, sample)
        })
      }
      return
    }
    const when = ctx.currentTime
    // Suppress barely separated copies of a distant sound, e.g. a beam
    // reflecting several times, while leaving the driver's own cues intact.
    const stamp = custom ?? (rate === 1 || key === 'land' ? key : 'burn')
    if (volume < 0.7 && when - (this.last.get(stamp) ?? -1) < (rate === 1 ? 0.035 : 0.115)) return
    if (this.voices.size >= 36) {
      if (volume < 0.85) return
      this.voices.values().next().value?.()
    }
    this.last.set(stamp, when)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    // One playback feeds the direct and reflected paths. Stereo arrivals
    // are separate sample delays and equal-power gains for the two ears.
    const nodes: AudioNode[] = []
    const detach: (() => void)[] = []
    let tail = 0
    const attach = (node: AudioNode, room: number) => {
      const release = this.world!.attach(node, room)
      if (release) detach.push(release)
    }
    if (!rays?.length || space < 0) {
      const gain = ctx.createGain(),
        stereo = ctx.createStereoPanner()
      gain.gain.value = volume * 0.77
      stereo.pan.value = clamp(pan, -1, 1)
      source.connect(gain).connect(stereo)
      attach(stereo, space)
      nodes.push(gain, stereo)
    }
    if (rays?.length) {
      const mono = ctx.createGain(),
        pair = ctx.createChannelMerger(2)
      mono.channelCountMode = 'explicit'
      mono.channelCount = 1
      mono.gain.value = volume * 0.77
      source.connect(mono)
      nodes.push(mono, pair)
      for (const ray of rays) {
        if (!ray.order && space < 0) continue
        let feed: AudioNode = mono
        if (ray.cutoff) {
          const filter = ctx.createBiquadFilter()
          filter.type = 'lowpass'
          filter.Q.value = -3.0103
          filter.frequency.value = Math.min(ray.cutoff, ctx.sampleRate * 0.45)
          mono.connect(filter)
          nodes.push(filter)
          feed = filter
        }
        for (let side = 0; side < 2; side++) {
          const delay = ctx.createDelay(1.5),
            gain = ctx.createGain()
          const projected = side ? ray.pan : -ray.pan
          const dt = ray.delay + (projected < 0 ? earLag(ray.pan) : 0)
          delay.delayTime.value = dt
          gain.gain.value = ray.gain * Math.sqrt(0.5 * (1 + projected))
          feed.connect(delay).connect(gain).connect(pair, 0, side)
          tail = Math.max(tail, dt)
          nodes.push(delay, gain)
        }
      }
      attach(pair, Math.max(0, space))
    }
    let timer: number | undefined
    const finish = () => {
      if (!this.voices.delete(source)) return
      if (timer !== undefined) window.clearTimeout(timer)
      source.onended = null
      source.stop()
      source.disconnect()
      for (const node of nodes) node.disconnect()
      for (const release of detach) release()
    }
    this.voices.set(source, finish)
    source.onended = () => {
      // Preserve the tail of the furthest reflected path.
      if (tail > 0) timer = window.setTimeout(finish, 1000 * tail + 80)
      else finish()
    }
    source.start()
  }
  warning(pan: number) {
    this.play('lock', 0.94, pan)
  }
  menu(cue: MenuCue) {
    this.unlock()
    if (!this.enabled || !this.master || !this.ctx || document.hidden) return
    if (this.clips.scanning) {
      const start = performance.now(),
        generation = this.generation
      void this.clips.menuLoaded.then(() => {
        if (generation === this.generation && performance.now() - start < 900) this.play(cue, 0.85)
      })
    } else this.play(cue, 0.85)
  }
  preview(key: Cue) {
    this.unlock()
    const ctx = this.ctx
    if (ctx && ctx.state !== 'running')
      void ctx
        .resume()
        .then(() => this.play(key))
        .catch(() => {})
    else this.play(key)
  }
  message(direct = false, team = false) {
    this.play(direct ? 'privatechat' : team ? 'teamchat' : 'chat', 0.8)
  }
  event({ cue, volume, pan, space, rate, rays, sample }: Playback) {
    this.play(cue, volume, pan, true, space, rate, rays, sample)
  }
  silence() {
    this.coverBus.reset()
    this.listen(0)
    this.generation++
    for (const finish of this.voices.values()) finish()
    this.voices.clear()
    this.last.clear()
    this.flags.clear()
  }
}
