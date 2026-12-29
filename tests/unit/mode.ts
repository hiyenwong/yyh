import { publicLocales } from '../../src/i18n/locale'

// The unit suite runs twice: once in the shipped single-language mode, and once with APP_ENV=test PUBLIC_LOCALES=en,zh.
// Cases that only make sense with both public languages use `itBilingual`; the single-language run has its own cases.
export const bilingual = publicLocales.length > 1
