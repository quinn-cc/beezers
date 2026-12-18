const list = document.getElementById('files')
const suggestion = document.getElementById('suggestion')
const checksums = document.getElementById('checksums')
const installNote = document.getElementById('install-note')
const release = document.getElementById('release')
const info = document.getElementById('build-info')
const channels = document.querySelectorAll('[data-channel]')
let request
const platform = navigator.userAgentData?.platform ?? navigator.platform ?? ''
const preference = /^win/i.test(platform)
  ? 'windows'
  : /^mac/i.test(platform)
    ? 'mac'
    : /^linux/i.test(platform) && !/arm|aarch|cros/i.test(platform + ' ' + navigator.userAgent)
      ? 'linux'
      : null
const mobile =
  navigator.userAgentData?.mobile ||
  /android|iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (preference === 'mac' && navigator.maxTouchPoints > 1)
const node = (tag, text, style) => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (style) el.className = style
  return el
}
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '#' + name)
  svg.append(use)
  svg.setAttribute('aria-hidden', 'true')
  return svg
}
const label = (entry) => (entry.bytes / 1048576).toFixed(1) + ' MB'
function link(file, primary, base, nightly) {
  const action = nightly ? 'Get Nightly for ' : 'Download for '
  const a = node('a', primary ? action + file.os : 'Download', primary ? 'download' : 'file')
  a.href = base + file.name
  a.download = file.name
  a.title = file.name + ' · SHA-256 ' + file.sha256
  if (!primary) a.setAttribute('aria-label', 'Download ' + (nightly ? 'Nightly ' : '') + file.title)
  a.prepend(icon('get'))
  return a
}
function show(manifest, nightly) {
  const build = manifest.nightly + '.' + manifest.attempt
  if (
    nightly &&
    (manifest.channel !== 'nightly' ||
      !/^[1-9]\d{0,9}\.[1-9]\d{0,5}$/.test(build) ||
      !/^[a-f0-9]{40}$/.test(manifest.revision) ||
      !Number.isSafeInteger(manifest.protocol) ||
      !Number.isFinite(Date.parse(manifest.created)))
  )
    throw Error()
  const base = nightly ? './nightly/' + build + '/' : './'
  const prefix = nightly ? 'Beezers-Nightly-' + build + '-' : 'Beezers-'
  const files = manifest.files.filter(
    (f) =>
      f.name.startsWith(prefix) &&
      /^(?:Windows-x64\.exe|macOS-(?:arm64|x64)\.pkg|Linux-x64\.(?:run|deb)|Server\.zip)$/.test(
        f.name.slice(prefix.length),
      ) &&
      /^[0-9a-f]{64}$/.test(f.sha256) &&
      f.bytes > 0 &&
      ['mac', 'windows', 'linux', 'server'].includes(f.kind),
  )
  if (nightly && (!files.length || files.length !== manifest.files.length)) throw Error()
  if (manifest.play) {
    const url = new URL(manifest.play, location.href)
    if (url.protocol === 'https:' || url.origin === location.origin)
      for (const a of document.querySelectorAll('[data-game]')) a.href = url.href
  }
  if (manifest.practice) {
    for (const a of document.querySelectorAll('a[data-game]:not(.word)'))
      a.replaceChildren('Play with bots', icon('arrow'))
  }
  list.replaceChildren()
  if (!files.length) {
    list.append(
      node('p', 'No installers have been published on this server yet. You can play in the browser.'),
    )
  } else {
    release.textContent = nightly
      ? 'Nightly #' + (manifest.attempt === 1 ? manifest.nightly : build) + ' · ' + manifest.version
      : 'Version ' + manifest.version
    if (nightly) {
      const date = new Date(manifest.created).toISOString().slice(0, 16).replace('T', ' ')
      info.textContent =
        date + ' UTC  ·  ' + manifest.revision.slice(0, 8) + '  ·  Protocol ' + manifest.protocol
      info.hidden = false
    }
    checksums.href = base + 'SHA256SUMS'
    checksums.hidden = false
    installNote.hidden = !files.some((file) => file.kind === 'windows' || file.kind === 'mac')
    for (const file of files) {
      const row = node('article')
      row.append(
        icon(file.kind),
        node('h3', file.title),
        node('span', file.detail, 'platform'),
        node('span', label(file), 'size'),
        link(file, false, base, nightly),
      )
      list.append(row)
    }
  }
  const recommended = !mobile && files.find((f) => f.kind === preference)
  if (recommended) {
    suggestion.append(
      link(recommended, true, base, nightly),
      node('p', recommended.detail + '  ·  ' + label(recommended), 'hint'),
    )
  } else if (nightly) {
    const a = node('a', 'See nightly downloads', 'download')
    a.href = '#builds'
    a.append(icon('arrow'))
    suggestion.append(a)
  } else {
    const a = node('a', manifest.practice ? 'Play with bots' : 'Play in browser', 'download')
    a.href = document.querySelector('[data-game]').href
    a.append(icon('arrow'))
    suggestion.append(a)
  }
}
async function load() {
  request?.abort()
  request = new AbortController()
  const { signal } = request
  const nightly = new URL(location.href).searchParams.get('channel') === 'nightly'
  for (const button of channels)
    button.setAttribute('aria-pressed', String((button.dataset.channel === 'nightly') === nightly))
  document.getElementById('stable-copy').hidden = nightly
  document.getElementById('nightly-copy').hidden = !nightly
  document.getElementById('channel-heading').textContent = nightly ? 'Nightly downloads' : 'All downloads'
  release.textContent = nightly ? 'Beezers Nightly' : 'Beezers for desktop'
  checksums.hidden = info.hidden = installNote.hidden = true
  checksums.removeAttribute('href')
  suggestion.replaceChildren()
  list.replaceChildren(node('p', 'Checking available builds…'))
  try {
    const r = await fetch(nightly ? './nightly/manifest.json' : './manifest.json', {
      cache: 'no-store',
      signal,
    })
    if (!r.ok) throw Error()
    const manifest = await r.json()
    if (!signal.aborted) show(manifest, nightly)
  } catch {
    if (signal.aborted) return
    const message = nightly
      ? 'Nightly is currently unavailable. Choose Stable to download the latest release.'
      : 'The download list could not be loaded. Refresh this page to retry.'
    suggestion.replaceChildren(node('p', message, 'lead'))
    if (nightly && location.origin !== 'https://beezers.io') {
      const official = node('a', 'Check Nightly on Beezers.io', 'download')
      official.href = 'https://beezers.io/downloads/?channel=nightly'
      suggestion.append(official)
    }
    list.replaceChildren()
  }
}
for (const button of channels)
  button.addEventListener('click', () => {
    const url = new URL(location.href)
    url.hash = ''
    if (button.dataset.channel === 'nightly') url.searchParams.set('channel', 'nightly')
    else url.searchParams.delete('channel')
    if (url.href !== location.href) history.pushState(null, '', url)
    load()
  })
// Jumping between the requirements and downloads keeps the current list in place.
window.addEventListener('popstate', () => {
  const nightly = new URL(location.href).searchParams.get('channel') === 'nightly'
  if (nightly !== document.getElementById('stable-copy').hidden) load()
})
load()
