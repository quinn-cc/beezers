const list = document.getElementById('files')
const suggestion = document.getElementById('suggestion')
const source = './manifest.json'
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
function link(file, primary) {
  const a = node('a', primary ? 'Download for ' + file.os : 'Download', primary ? 'download' : 'file')
  a.href = './' + file.name
  a.download = file.name
  a.title = file.name + ' · SHA-256 ' + file.sha256
  if (!primary) a.setAttribute('aria-label', 'Download ' + file.title)
  a.prepend(icon('get'))
  return a
}
function show(manifest) {
  const files = manifest.files.filter(
    (f) =>
      /^Beezers-[a-zA-Z0-9-]+\.(run|deb|pkg|exe|zip)$/.test(f.name) &&
      /^[0-9a-f]{64}$/.test(f.sha256) &&
      f.bytes > 0 &&
      ['mac', 'windows', 'linux', 'server'].includes(f.kind),
  )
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
    document.getElementById('release').textContent = 'Version ' + manifest.version
    document.getElementById('checksums').hidden = false
    document.getElementById('requirements').hidden = false
    for (const file of files) {
      const row = node('article')
      row.append(
        icon(file.kind),
        node('h3', file.title),
        node('span', file.detail, 'platform'),
        node('span', label(file), 'size'),
        link(file, false),
      )
      list.append(row)
    }
  }
  const recommended = !mobile && files.find((f) => f.kind === preference)
  if (recommended) {
    suggestion.append(
      link(recommended, true),
      node('p', recommended.detail + '  ·  ' + label(recommended), 'hint'),
    )
  } else {
    const a = node('a', manifest.practice ? 'Play with bots' : 'Play in browser', 'download')
    a.href = document.querySelector('[data-game]').href
    a.append(icon('arrow'))
    suggestion.append(a)
  }
}
fetch(source, { cache: 'no-store' })
  .then((r) => {
    if (!r.ok) throw Error()
    return r.json()
  })
  .then(show)
  .catch(() => {
    list.replaceChildren(node('p', 'The download list could not be loaded. Refresh this page to retry.'))
  })
