// Keep the preference separate from the language chosen for this session.
// Auto must be resolved again after a browser or OS language change.
export const languageNames = { en: 'English', es: 'Español', fr: 'Français' } as const
export type Language = keyof typeof languageNames
export type LanguageChoice = Language | 'auto'
export const languages = Object.keys(languageNames) as Language[]
export const defaultLanguage: Language = 'en'

export function browserLanguages(
  nav: Partial<Pick<Navigator, 'languages' | 'language'>> = globalThis.navigator,
): readonly string[] {
  return nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : []
}

export function resolveLanguage(choice: LanguageChoice, preferred: readonly string[] = []): Language {
  if (choice !== 'auto') return Object.hasOwn(languageNames, choice) ? choice : defaultLanguage
  for (const entry of preferred) {
    // Browsers use BCP 47, while SDL and Unix locales can use es_MX.UTF-8.
    const tag = entry.trim().split(/[.@]/)[0].replaceAll('_', '-').toLowerCase()
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) continue
    const base = tag.split('-')[0]
    if (Object.hasOwn(languageNames, base)) return base as Language
  }
  return defaultLanguage
}
