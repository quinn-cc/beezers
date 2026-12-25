import {
  browserLanguages,
  defaultLanguage,
  resolveLanguage,
  type Language,
  type LanguageChoice,
} from './languages.js'

type Dictionary = Readonly<Record<string, string>>
type Values = Readonly<Record<string, string | number>>
// Vite fetches only the selected translation. The desktop panel bundles both
// imports locally, so switching languages does not need a working network.
const catalogs = {
  es: () => import('./locales/es.js'),
  fr: () => import('./locales/fr.js'),
} satisfies Record<Exclude<Language, 'en'>, () => Promise<{ default: Dictionary }>>

export let language: Language = defaultLanguage
export let automaticLanguage: Language = defaultLanguage
let dictionary: Dictionary = {}
let numbers = new Intl.NumberFormat(language)
let plurals = new Intl.PluralRules(language)
let revision = 0

// Each client has one UI per JS realm. Suppress an outdated import when a
// second selection arrives while the first language is still loading.
export async function setLanguage(choice: LanguageChoice, preferred = browserLanguages()) {
  const ticket = ++revision
  const previous = automaticLanguage
  automaticLanguage = resolveLanguage('auto', preferred)
  let next = resolveLanguage(choice, preferred)
  if (next === language) return previous !== automaticLanguage
  let messages: Dictionary = {}
  if (next !== 'en') {
    try {
      messages = (await catalogs[next]()).default
    } catch {
      // A failed chunk request must not prevent joining a match.
      next = defaultLanguage
    }
  }
  if (revision !== ticket) return false
  dictionary = messages
  language = next
  numbers = new Intl.NumberFormat(next)
  plurals = new Intl.PluralRules(next)
  // The Vulkan process only provides a canvas shim. Its UI runs in a
  // separate WebKit/Chromium document that has its own copy of this module.
  if (globalThis.document?.documentElement) document.documentElement.lang = next
  return true
}

// Only authored display text is looked up. Names, codes and chat are values,
// never message keys. A value is inserted once, even if it contains braces.
export function tr(source: string, values?: Values) {
  const text = Object.hasOwn(dictionary, source) ? dictionary[source] || source : source
  if (!values) return text
  return text.replace(/\{([a-zA-Z]\w*)\}/g, (original, key: string) => {
    if (!Object.hasOwn(values, key)) return original
    const value = values[key]
    return typeof value === 'number' ? numbers.format(value) : value
  })
}

export function quantity(count: number, one: string, other: string, values?: Values) {
  return tr(plurals.select(count) === 'one' ? one : other, { ...values, count })
}
