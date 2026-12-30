// The languages the public site shows. Kept free of framework imports so next.config.ts can load it.
const allLocales = ['en', 'zh'] as const
type KnownLocale = (typeof allLocales)[number]

/** Shown on the public site until the Chinese pages are released. Not an environment switch. */
const releasedLocales: readonly KnownLocale[] = ['en']

/**
 * The bilingual regression suites need both languages. That override is honoured only when APP_ENV is `test`,
 * so a production process can never be switched by a stray variable.
 */
export function resolvePublicLocales(env: Readonly<Record<string, string | undefined>>): readonly KnownLocale[] {
  const override = env.PUBLIC_LOCALES
  if (env.APP_ENV !== 'test' || !override) return releasedLocales
  const requested = override.split(',').map((value) => value.trim())
  const known = allLocales.filter((locale) => requested.includes(locale))
  // English is always public; an unknown or empty entry makes the whole override invalid.
  return known.includes('en') && requested.every((value) => known.includes(value as KnownLocale)) ? known : releasedLocales
}

export const publicLocales = resolvePublicLocales(process.env)

export const isPublicLocale = (value: string): boolean => (publicLocales as readonly string[]).includes(value)
