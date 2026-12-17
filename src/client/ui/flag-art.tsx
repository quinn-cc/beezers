import { useMemo, useState } from 'preact/hooks'

// The validated pack supplies raw PNG bytes. Keep the flag's name and code
// in the UI even when the browser cannot decode an optional print.
export function FlagArt({ image }: { image: string }) {
  const source = useMemo(() => 'data:image/png;base64,' + image, [image])
  const [failed, setFailed] = useState<string>()
  if (failed === image || !image.startsWith('iVBORw0KGgo')) return null
  return <img class="flag-art" src={source} alt="" decoding="async" onError={() => setFailed(image)} />
}
