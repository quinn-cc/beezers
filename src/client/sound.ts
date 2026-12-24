import { audibleGain, earLag, type Arrival } from './propagation.js'
import { CoverAudio, type Layer, type Direction } from './cover-audio.js'
import type { Flag } from '../shared/content.js'
import {
  BuildingBus,
  RecentSounds,
  directVoices,
  reflectedVoices,
  reflectionPriority,
  voicePriority,
} from './acoustics.js'
import { clamp } from '../shared/geometry.js'
import { defaultVolume, type Prefs } from './profile.js'
import { type Cue, type Playback } from './cues.js'
import { Clips } from './clips.js'
import { flagBuffer, FlagSounds } from './flag-sounds.js'
import type { MenuCue } from './ui/menu-sounds.js'

type RoutedContext = AudioContext & { sinkId?: string; setSinkId?: (id: string) => Promise<void> }

interface Voice {
  priority: number
  until: number
  finish(): void
}

// Prefer a spent direct path (its last echoes may still be draining),
// then the least important voice. Set order breaks ties oldest first.
function admit(pool: Set<Voice>, limit: number, priority: number, now: number, echo = false) {
  if (pool.size < limit) return true
  let victim: Voice | undefined
  for (const voice of pool) {
    if (voice.until <= now) {
      victim = voice
      break
    }
    if (
      (voice.priority < priority || (!echo && voice.priority === priority)) &&
      (!victim || voice.priority < victim.priority)
    )
      victim = voice
  }
  if (!victim) return false
  victim.finish()
  return true
}

// The compressor has a finite attack. Guard simultaneous transients
// without changing its settings or the ordinary part of the waveform.
function peakGuard(ctx: AudioContext, compressor: DynamicsCompressorNode) {
  const input = ctx.createGain()
  input.gain.value = 1 / 32
  const guard = ctx.createWaveShaper()
  const curve = new Float32Array(16385)
  for (let i = 0; i < curve.length; i++) {
    const x = (i - 8192) / 256
    const excess = Math.abs(x) - 0.875
    curve[i] = excess <= 0 ? x : Math.sign(x) * (1 - 0.125 ** 2 / (0.125 + excess))
  }
  guard.curve = curve
  compressor.connect(input).connect(guard).connect(ctx.destination)
  return guard
}

export class Sound {
  private readonly clips = new Clips()
  private ctx?: RoutedContext
  private flags = new FlagSounds((wav) => flagBuffer(this.ctx!, wav))
  private limiter?: AudioNode
  private world?: BuildingBus
  listen(space: number, zoned = false) {
    this.world?.listen(space, zoned)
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
    const buffer = this.clips.get(part.cue)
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
  private voices = new Set<Voice>()
  private reflections = new Set<Voice>()
  private recent = new RecentSounds()
  private master = defaultVolume
  get state() {
    if (!this.enabled || this.master === 0) return 'Muted'
    if (!this.ctx) return 'Waiting for audio'
    if (this.ctx.state !== 'running') return 'Audio paused'
    if (!this.clips.available) return this.clips.scanning ? 'Loading sounds' : 'Audio unavailable'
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
    this.reflections.clear()
    this.recent.clear()
    this.flags.clear()
    this.ctx = ctx
    this.resuming = undefined
    this.out = ctx.createGain()
    this.world = new BuildingBus(ctx, this.out)
    this.out.gain.value = this.enabled ? this.master : 0
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -13
    limiter.ratio.value = 5
    limiter.attack.value = 0.002
    limiter.release.value = 0.19
    this.out.connect(limiter)
    this.limiter = peakGuard(ctx, limiter)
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
    this.play('land', 0.74, 0, 0, -1, on ? 1.95 : 1.55)
  }
  private play(
    key: Cue,
    volume = 1,
    pan = 0,
    waitMs = 330,
    space = -1,
    rate = 1,
    rays?: Arrival[],
    sample?: string,
    distanceGain?: number,
  ) {
    const ctx = this.ctx
    if (!ctx || !this.enabled || !this.master || !this.out || document.hidden || volume < audibleGain) return
    const custom = this.flags.get(sample)
    const buffer = custom ?? this.clips.get(key)
    const priority = voicePriority(space, volume, rays, distanceGain, key)
    if (!buffer || ctx.state !== 'running') {
      // A single press can resume audio and launch a shot while clips are
      // still loading. Wait for both, without replaying a distant backlog.
      const loading = !buffer && this.clips.loading(key)
      if (waitMs && (space < 0 || volume >= 0.2) && (loading || this.resuming)) {
        const generation = this.generation,
          start = performance.now()
        void Promise.all([loading, this.resuming]).then(() => {
          if (this.ctx === ctx && generation === this.generation && performance.now() - start < waitMs)
            this.play(key, volume, pan, 0, space, rate, rays, sample, distanceGain)
        })
      }
      return
    }
    const now = ctx.currentTime
    if (!admit(this.voices, directVoices, priority, now)) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    // One playback feeds the direct and reflected paths. Stereo arrivals
    // are separate sample delays and equal-power gains for the two ears.
    const nodes: AudioNode[] = []
    const detach: (() => void)[] = []
    let tail = 0,
      directDelay = 0
    // Schedule the shared time of flight once. Each ear then buffers only
    // its extra delay, rather than two full trips across the arena.
    const flight = space >= 0 && rays?.length ? rays[0].delay : 0
    const end = now + flight + buffer.duration / rate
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
    if (rays?.length && (space >= 0 || rays.length > 1)) {
      const mono = ctx.createGain(),
        pair = ctx.createChannelMerger(2)
      mono.channelCountMode = 'explicit'
      mono.channelCount = 1
      mono.gain.value = volume * 0.77
      source.connect(mono)
      nodes.push(mono, pair)
      for (const ray of rays) {
        if (!ray.order && space < 0) continue
        const rank = reflectionPriority(priority, ray.gain)
        if (ray.order && !admit(this.reflections, reflectedVoices, rank, now, true)) continue
        const path: AudioNode[] = []
        let feed: AudioNode = mono
        if (ray.cutoff) {
          const filter = ctx.createBiquadFilter()
          filter.type = 'lowpass'
          filter.Q.value = -3.0103
          filter.frequency.value = Math.min(ray.cutoff, ctx.sampleRate * 0.45)
          mono.connect(filter)
          path.push(filter)
          feed = filter
        } else if (ray.order) {
          feed = ctx.createGain()
          mono.connect(feed)
          path.push(feed)
        }
        let delayTime = 0
        for (let side = 0; side < 2; side++) {
          const projected = side ? ray.pan : -ray.pan
          const dt = Math.max(0, ray.delay - flight) + (projected < 0 ? earLag(ray.pan) : 0)
          const gain = ctx.createGain()
          gain.gain.value = ray.gain * Math.sqrt(0.5 * (1 + projected))
          const delay = ctx.createDelay(dt + 0.001)
          delay.delayTime.value = dt
          feed.connect(delay).connect(gain).connect(pair, 0, side)
          delayTime = Math.max(delayTime, dt)
          path.push(delay, gain)
        }
        tail = Math.max(tail, delayTime)
        if (ray.order) {
          const echo: Voice = {
            priority: rank,
            until: end + delayTime,
            finish: () => {
              if (!this.reflections.delete(echo)) return
              mono.disconnect(path[0])
              for (const node of path) node.disconnect()
              path.length = 0
            },
          }
          this.reflections.add(echo)
          detach.push(echo.finish)
        } else {
          directDelay = delayTime
          nodes.push(...path)
        }
      }
      attach(pair, Math.max(0, space))
    }
    let timer: number | undefined
    const finish = () => {
      if (!this.voices.delete(voice)) return
      if (timer !== undefined) window.clearTimeout(timer)
      source.onended = null
      source.stop()
      source.disconnect()
      for (const release of detach) release()
      for (const node of nodes) node.disconnect()
    }
    const voice = { priority, until: end + directDelay, finish }
    this.voices.add(voice)
    source.onended = () => {
      // Preserve the tail of the furthest reflected path.
      if (tail > 0) timer = window.setTimeout(finish, 1000 * tail + 80)
      else finish()
    }
    source.start(now + flight)
  }
  warning(pan: number) {
    this.play('lock', 0.94, pan)
  }
  menu(cue: MenuCue) {
    this.unlock()
    this.play(cue, 0.85, 0, 900)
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
  message(cue: 'privatechat' | 'teamchat' | 'chat') {
    this.play(cue, 0.8)
  }
  event(sound: Playback) {
    if (!this.recent.accept(sound)) return
    const { cue, volume, pan, space, rate, rays, sample, distanceGain } = sound
    this.play(cue, volume, pan, 330, space, rate, rays, sample, distanceGain)
  }
  silence() {
    this.coverBus.reset()
    this.listen(0)
    this.generation++
    for (const { finish } of this.voices.values()) finish()
    this.voices.clear()
    this.reflections.clear()
    this.recent.clear()
    this.flags.clear()
  }
}
