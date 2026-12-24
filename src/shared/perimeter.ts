import type { Layout } from './content.js'

type Triple = [number, number, number]
type Stone = {
  part: 'wall' | 'deck' | 'post' | 'cap'
  center: Triple
  size: Triple
}

function side(map: Layout, i: number) {
  const span = map.size[i % 2],
    edge = map.size[1 - (i % 2)] / 2
  const angle = (i * Math.PI) / 2
  const stones: Stone[] = []
  function add(part: Stone['part'], center: Triple, size: Triple) {
    stones.push({ part, center, size })
  }
  const crown = 1.57,
    cap = 0.193,
    height = crown - cap / 2
  add('wall', [0, height / 2, edge + 0.39], [span + 0.8, height, 0.81])
  add('deck', [0, crown, edge + 0.41], [span + 0.8, cap, 1.04])
  const count = Math.ceil(span / 11)
  for (let j = 0; j < count; j++) {
    const x = span * (j / count - 0.5)
    const h = j % 3 === 0 ? 2.88 : 1.87
    add('post', [x, h / 2, edge + 0.521], [1.02, h, 1.17])
    add('cap', [x, h, edge + 0.52], [1.27, 0.234, 1.29])
  }
  return { angle, stones }
}

const cache = new WeakMap<Layout, ReturnType<typeof side>[]>()

// The generated rim is visual only. Authored meshes supply their own walls.
export function perimeter(map: Layout) {
  let sides = cache.get(map)
  if (!sides) {
    sides = map.surface ? [] : [0, 1, 2, 3].map((i) => side(map, i))
    cache.set(map, sides)
  }
  return sides
}
