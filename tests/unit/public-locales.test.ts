import { expect, it } from 'vitest'
import { isPublicLocale, publicLocales, resolvePublicLocales } from '../../src/i18n/public-locales'

it('shows English only unless a test run asks for both languages', () => {
  expect(resolvePublicLocales({})).toEqual(['en'])
  expect(resolvePublicLocales({ APP_ENV: 'test' })).toEqual(['en'])
  expect(resolvePublicLocales({ APP_ENV: 'test', PUBLIC_LOCALES: 'en,zh' })).toEqual(['en', 'zh'])
  expect(resolvePublicLocales({ APP_ENV: 'test', PUBLIC_LOCALES: 'zh, en' })).toEqual(['en', 'zh'])
})

it('ignores the override outside APP_ENV=test and anything that is not a known language', () => {
  for (const APP_ENV of ['production', 'development', undefined]) {
    expect(resolvePublicLocales({ APP_ENV, PUBLIC_LOCALES: 'en,zh' })).toEqual(['en'])
  }
  for (const PUBLIC_LOCALES of ['', 'fr', 'en,fr', 'zh', ',']) {
    expect(resolvePublicLocales({ APP_ENV: 'test', PUBLIC_LOCALES })).toEqual(['en'])
  }
})

it('answers isPublicLocale from the resolved list', () => {
  expect(isPublicLocale('en')).toBe(true)
  expect(isPublicLocale('zh')).toBe(publicLocales.includes('zh'))
  expect(isPublicLocale('fr')).toBe(false)
})
