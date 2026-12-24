// Precompute the entire straight-alpha palette. The canvas and the Vulkan
// instrument stream accept the same eight-digit colors without allocations.
function fade(from: string, to: string) {
  const channels = (color: string) => [1, 3, 5, 7].map((i) => parseInt(color.slice(i, i + 2), 16))
  const start = channels(from),
    end = channels(to)
  const palette = Array.from({ length: 129 }, (_, i) => {
    const t = i / 128
    return (
      '#' +
      start
        .map((value, k) =>
          Math.round(value + t * (end[k] - value))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    )
  })
  // A roof still under the treads stays legible. Above it use a smooth
  // eight-metre transition in either direction, independent of frame rate.
  return (above: number) => {
    const t = Math.max(0, Math.min(1, above / 8))
    return palette[Math.round(t * t * (3 - 2 * t) * 128)]
  }
}

export const radarInk = {
  solid: fade('#718e8fcb', '#5e858964'),
  transparent: fade('#619da08c', '#5e858964'),
  edge: fade('#bad3cdad', '#92bcbc65'),
  ramp: fade('#908766ca', '#5e858964'),
  arrows: fade('#f1dfb7dd', '#c9c2a881'),
  low: fade('#61838791', '#5e858957'),
  high: fade('#7c9e9fa6', '#5e858957'),
  tower: fade('#97b3afa8', '#5e858957'),
  rim: fade('#bddbd454', '#92bcbc39'),
}

// Two adjacent wall sections overlap on vertical faces. Split optical
// depth so a shared edge keeps its exact strength throughout a crossfade.
const wall = Array.from(
  { length: 129 },
  (_, i) =>
    '#ceece2' +
    Math.round(255 * (1 - (1 - 217 / 255) ** (i / 128)))
      .toString(16)
      .padStart(2, '0'),
)
export function wallInk(weight: number) {
  return wall[Math.round(128 * weight)]
}
