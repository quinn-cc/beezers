import { samples, cueIds, type Cue } from '../shared/samples.js'

async function decode(ctx: AudioContext, cue: Cue) {
  const url = '/sounds/' + samples[cue] + '.wav'
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch(url, {
        mode: 'same-origin',
        redirect: 'error',
        signal: controller.signal,
      })
      if (response.ok) return await ctx.decodeAudioData(await response.arrayBuffer())
      if (response.status < 500) break
    } catch {
      // A transient failure should not prevent the remaining effects from loading.
    } finally {
      clearTimeout(timer)
    }
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 180))
  }
  console.warn('Could not load ' + url)
}

// Start the two menu cues first so the click that unlocks Web Audio can play.
const priority: Cue[] = ['pickup', 'drop']
export class Clips {
  private buffers = new Map<Cue, AudioBuffer>()
  private pending = new Map<Cue, Promise<void>>()
  get scanning() {
    return this.pending.size > 0
  }
  loading(cue: Cue) {
    return this.pending.get(cue)
  }
  get available() {
    return this.buffers.size > 0
  }
  get(key: Cue) {
    return this.buffers.get(key)
  }
  async load(ctx: AudioContext) {
    // Each effect can play as soon as its own decoder finishes. A stalled
    // fetch must not hold up a ready shot, warning or menu click.
    const buffers = new Map<Cue, AudioBuffer>()
    const pending = new Map<Cue, Promise<void>>()
    const done = new Map<Cue, () => void>()
    for (const cue of cueIds) pending.set(cue, new Promise((resolve) => done.set(cue, resolve)))
    this.pending = pending
    this.buffers = buffers
    const queue = [...priority, ...cueIds.filter((cue) => !priority.includes(cue))]
    const worker = async () => {
      while (queue.length) {
        const cue = queue.shift()!
        const audio = await decode(ctx, cue)
        if (audio) buffers.set(cue, audio)
        pending.delete(cue)
        done.get(cue)!()
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
  }
}
