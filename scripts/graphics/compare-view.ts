const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const all = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button'))
const modes = Array.from(document.querySelectorAll<HTMLButtonElement>('.modes button'))
const slider = get<HTMLInputElement>('slider')
let pick = 0
function split(n: number) {
  slider.value = String(n)
  slider.setAttribute('aria-valuetext', Math.round(n) + ' percent of the left image visible')
  document.documentElement.style.setProperty('--split', n + '%')
  modes.forEach((b, i) => b.setAttribute('aria-pressed', String(n === 100 - i * 50)))
  get('right').hidden = n > 82
  get('left').hidden = n < 18
}
function choose(index: number) {
  pick = (index + all.length) % all.length
  const btn = all[pick],
    d = btn.dataset
  get<HTMLImageElement>('before').src = d.before!
  get<HTMLImageElement>('after').src = btn.querySelector('img')!.src
  get('left').textContent = modes[0].textContent = d.left!
  get('right').textContent = modes[2].textContent = d.right!
  get('heading').textContent = d.heading!
  get('number').textContent = String(pick + 1).padStart(2, '0') + ' / ' + String(all.length).padStart(2, '0')
  get('description').textContent = d.details!
  all.forEach((b) => b.setAttribute('aria-current', String(b === btn)))
  const parent = btn.parentElement!
  if (innerWidth <= 1010) {
    parent.scrollLeft +=
      btn.getBoundingClientRect().left -
      parent.getBoundingClientRect().left -
      (parent.clientWidth - btn.clientWidth) / 2
  } else {
    const tab = btn.getBoundingClientRect(),
      list = parent.getBoundingClientRect()
    if (tab.bottom > list.bottom) parent.scrollTop += tab.bottom - list.bottom
    if (tab.top < list.top) parent.scrollTop += tab.top - list.top
  }
  if (location.hash !== '#' + btn.id) history.replaceState(null, '', '#' + btn.id)
  split(50)
}
slider.addEventListener('input', () => split(Number(slider.value)))
slider.addEventListener('dblclick', () => split(50))
get('previous').onclick = () => choose(pick - 1)
get('next').onclick = () => choose(pick + 1)
all.forEach((b, i) => (b.onclick = () => choose(i)))
modes.forEach((b, i) => (b.onclick = () => split(100 - i * 50)))
document.addEventListener('keydown', (event) => {
  if (event.target === slider || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'ArrowRight') choose(pick + 1)
  if (event.key === 'ArrowLeft') choose(pick - 1)
})
if (location.protocol === 'http:' || location.protocol === 'https:') get('play').hidden = false
const read = () =>
  Math.max(
    0,
    all.findIndex((b) => b.id === location.hash.slice(1)),
  )
window.addEventListener('hashchange', () => {
  const i = read()
  if (i !== pick) choose(i)
})
choose(read())
