const status = document.getElementById('status')
const publish = document.getElementById('publish')
const report = document.getElementById('report')
const byName = new Map()
const pending = new Map()
async function scan() {
  const r = await fetch('/api/sounds', { cache: 'no-store' })
  if (!r.ok) throw Error('Could not read the library. Refresh to try again.')
  const available = await r.json()
  status.textContent = available.length + ' of ' + byName.size + ' shared recordings available'
}
async function select(event) {
  const files = Array.from(event.currentTarget.files)
  event.currentTarget.value = ''
  pending.clear()
  publish.disabled = true
  report.textContent = 'Checking files…'
  for (const file of files) {
    const item = byName.get(file.name.toLowerCase())
    if (!item || file.size !== item.size) continue
    const bytes = await file.arrayBuffer()
    const signature = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    if (signature === item.sha256) pending.set(item.key, file)
  }
  report.textContent = pending.size
    ? pending.size + ' matching WAVs ready. Confirm to make them public.'
    : 'No matching recordings. Choose the extracted data folder.'
  publish.disabled = !pending.size
}
async function upload() {
  if (!pending.size) return
  publish.disabled = true
  const inputs = Array.from(document.querySelectorAll('input'))
  for (const x of inputs) x.disabled = true
  try {
    const total = pending.size
    let done = 0
    for (const [id, file] of pending) {
      report.textContent = 'Publishing ' + (done + 1) + ' of ' + total + ' · ' + file.name
      const r = await fetch('/api/sounds/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'audio/wav', 'X-SkyTreads': 'publish' },
        body: file,
      })
      if (!r.ok) throw Error((await r.json()).error ?? 'Upload failed.')
      pending.delete(id)
      done++
    }
    report.textContent = 'Published. Reopen the game to hear the sounds.'
    await scan()
  } catch (err) {
    report.textContent = err.message + ' Select Publish to retry.'
  } finally {
    publish.disabled = !pending.size
    for (const x of inputs) x.disabled = false
  }
}
try {
  const reference = await (await fetch('/sound-library/reference')).json()
  for (const [key, item] of Object.entries(reference)) byName.set(item.name, { ...item, key })
  await scan()
  if (publish) {
    for (const el of document.querySelectorAll('input')) el.addEventListener('change', select)
    publish.addEventListener('click', upload)
  }
} catch (e) {
  status.textContent = e.message
}
