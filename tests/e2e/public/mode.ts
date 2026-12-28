// The public suite runs in the shipped single-language mode, and again with PUBLIC_LOCALES=en,zh (the bilingual group).
export const bilingual = (process.env.PUBLIC_LOCALES ?? '').split(',').includes('zh')
/** Languages whose public pages exist in the current mode. */
export const pageLocales = bilingual ? (['en', 'zh'] as const) : (['en'] as const)
