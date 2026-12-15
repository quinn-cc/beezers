import type { InstancedBufferAttribute } from 'three'

// Several fixed steps can run before a WebGL draw. Preserve the start of
// the first dirty section until Three confirms it actually sent the data.
// The native renderer reads directly from the same backing array.
export class RingUpload {
  private begin?: number
  constructor(private attr: InstancedBufferAttribute) {
    attr.onUpload(() => {
      this.begin = undefined
    })
  }
  write(from: number, end: number) {
    const attr = this.attr
    const first = Math.min(this.begin ?? from, from)
    this.begin = first
    const start = first % attr.count
    const n = Math.min(attr.count, end - first)
    const left = Math.min(n, attr.count - start)
    attr.clearUpdateRanges()
    attr.addUpdateRange(start * attr.itemSize, left * attr.itemSize)
    if (left < n) attr.addUpdateRange(0, (n - left) * attr.itemSize)
    attr.needsUpdate = true
  }
}
