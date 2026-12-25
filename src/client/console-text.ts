import type { BattleReport } from '../shared/types.js'
import { language, tr } from './i18n.js'

export interface DriverName {
  start: number
  length: number
  team: string
}

// Metadata comes from the event, never from matching words in player text.
// Older servers still provide a complete plain-text line.
export function reportNames({ nameLength, text, team, by }: BattleReport): DriverName[] | undefined {
  if (!nameLength) return
  const names = [{ start: 0, length: nameLength, team }]
  if (by) names.push({ start: text.length - by.nameLength, length: by.nameLength, team: by.team })
  return names
}

// The existing protocol locates both pilot names by length. Localize only
// the intervening stock action, then recalculate the attacker's offset.
// Chat, arbitrary notices and older lines without name metadata stay verbatim.
export function reportLine(report: BattleReport) {
  const { nameLength, by } = report
  let text = report.text
  if (language !== 'en' && nameLength) {
    const end = by ? text.length - by.nameLength - 1 : text.length
    const action = text.slice(nameLength + 1, end)
    const pickup = /^(grabbed|dropped|passed) (.+) flag$/.exec(action)
    const phrase = pickup ? tr(pickup[1] + ' {flag} flag', { flag: tr(pickup[2]) }) : tr(action)
    if (phrase !== action) text = text.slice(0, nameLength + 1) + phrase + text.slice(end)
  }
  return { text, names: reportNames({ ...report, text }) }
}

export function consoleParts(line: { text: string; prefix?: string; names?: DriverName[] }) {
  const text = line.prefix ? line.prefix + ' ' + line.text : line.text
  const parts: (string | { name: string; team: string })[] = []
  let at = 0
  for (const { start, length, team } of line.names ?? []) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(length) ||
      start < at ||
      length <= 0 ||
      start + length > text.length
    )
      return [text]
    if (start > at) parts.push(text.slice(at, start))
    at = start + length
    parts.push({ name: text.slice(start, at), team })
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}
