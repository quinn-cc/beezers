import type { ApocalypseGate } from '../../src/shared/apocalypse.js'
import type { Gate, Layout } from '../../src/shared/content.js'
import { all, fail, field, type Node } from './format.js'

// A face number is twice the teleporter index, plus one for the back.
// Beezers uses oriented pairs. A half-turn exchanges front and back.
export function gatePairs(root: Node, gates: ApocalypseGate[]): Layout['gates'] {
  if (gates.length > 16) fail(root, 'at most eight pairs of teleporters are supported')
  const faces = gates.flatMap((g) => [g.name + ':f', g.name + ':b'])
  const ids = (n: Node) => {
    const text = n.args[0]?.replace(/^\//, '') ?? fail(n, 'missing teleporter endpoint')
    if (/^\d+$/.test(text)) {
      const id = Number(text)
      if (!faces[id]) fail(n, 'unknown teleporter face ' + text)
      return [id]
    }
    const name = /:[fb]$/.test(text) ? text : text + ':*'
    if (name.length > 256) fail(n, 'teleporter name too long')
    // Linear wildcard matching avoids compiling arbitrary map text into a regex.
    const matches = (s: string) => {
      let i = 0,
        j = 0,
        star = -1,
        last = 0
      while (i < s.length) {
        if (name[j] === '*') {
          star = j++
          last = i
        } else if (name[j] === '?' || name[j] === s[i]) {
          i++
          j++
        } else if (star !== -1) {
          j = star + 1
          i = ++last
        } else return false
      }
      while (name[j] === '*') j++
      return j === name.length
    }
    const selected = faces.flatMap((s, i) => (matches(s) ? [i] : []))
    if (!selected.length) fail(n, 'unknown teleporter ' + text)
    return selected
  }
  const links = new Map<number, number>()
  if (gates.length && all(root, 'define').some((def) => all(def, 'link').length))
    fail(root, 'put teleporter links at world scope with qualified gate names')
  for (const n of all(root, 'link')) {
    const to = ids(field(n, 'to'))
    if (to.length !== 1) fail(n, 'random teleporter destinations cannot be represented by a fixed pair')
    for (const face of ids(field(n, 'from'))) {
      if (links.has(face) && links.get(face) !== to[0]) fail(n, 'multiple destinations for ' + faces[face])
      links.set(face, to[0])
      gates[face >> 1][face % 2 ? 'back' : 'front'] = faces[to[0]]
    }
  }
  const targets = gates.map((gate, i) => {
    const front = links.get(2 * i),
      back = links.get(2 * i + 1)
    if (front === undefined && back === undefined) fail(root, 'missing teleporter routes for ' + gate.name)
    if (front !== undefined && back !== undefined && front >> 1 !== back >> 1)
      fail(root, 'both faces of ' + gate.name + ' must link to the same teleporter')
    return { front, back, to: (front ?? back!) >> 1 }
  })
  const pairs: Layout['gates'] = []
  const done = new Set<number>()
  const opposite = (i: number) => {
    const { front, back } = targets[i]
    return front !== undefined && back !== undefined && front !== back ? !!(front % 2) : undefined
  }
  const face = (back: boolean) => (back ? ('back' as const) : ('front' as const))
  function make(i: number, source: number, reverse: boolean): Gate {
    const {
      position: [x, y, z],
      size: [, height, width],
      rotation,
      border,
    } = gates[i]
    const here = targets[i],
      there = targets[source]
    const single = here.front === undefined || here.back === undefined
    const forced = opposite(source) === undefined
    return {
      at: [x, z],
      floor: y,
      yaw: (-90 - rotation + (reverse ? 180 : 0)) % 360,
      halfWidth: width + border,
      halfDepth: Math.max(0.01, border / 2),
      height,
      ...(single ? { entry: face((here.front === undefined) !== reverse) } : {}),
      ...(forced ? { exit: face(!!((there.front ?? there.back!) % 2) !== reverse) } : {}),
      ...(here.to === i ? { loop: true } : {}),
    }
  }
  for (const [i, a] of targets.entries()) {
    if (done.has(i)) continue
    const j = a.to === i ? targets.findIndex((t, k) => k !== i && t.to === i) : a.to
    if (j < 0 || done.has(j) || (targets[j].to !== i && targets[j].to !== j))
      fail(root, 'unpaired teleporter ' + gates[i].name)
    const flip = opposite(i) ?? opposite(j) ?? false
    for (const k of [i, j]) {
      if (opposite(k) !== undefined && opposite(k) !== (targets[k].to !== k && flip))
        fail(root, 'inconsistent teleporter orientation for ' + gates[k].name)
    }
    const exit = (k: number, other: number) => {
      if (targets[k].to !== k) return other
      if (
        opposite(other) !== undefined ||
        (targets[k].front ?? targets[k].back) !== (targets[other].front ?? targets[other].back)
      )
        fail(root, 'loop and incoming teleporter must share the same exit')
      return k
    }
    pairs.push([make(i, exit(i, j), false), make(j, exit(j, i), flip)])
    done.add(i)
    done.add(j)
  }
  return pairs
}
