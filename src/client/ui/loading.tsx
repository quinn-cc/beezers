// The first callback runs before paint. Wait for the next frame so a
// synchronous world build cannot hide the loading view. Background tabs
// may suspend animation frames entirely.
export function afterPaint() {
  return new Promise<void>((resolve) => {
    if (document.hidden) return resolve()
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(finish)
    })
    function finish() {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', finish)
      resolve()
    }
    document.addEventListener('visibilitychange', finish)
  })
}

export function Loading({ map }: { map: string }) {
  return (
    <section class="scrim arena-loading" role="status">
      <div>
        <span>Loading arena</span>
        <h2>{map}</h2>
        <div class="loader" />
      </div>
    </section>
  )
}
