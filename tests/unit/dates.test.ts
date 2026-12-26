import { expect, it } from 'vitest'
import { articleByline, deriveYear, formatExhibitionDates, validDate } from '../../src/lib/content/dates'

it('checks real dates without discarding month and year precision', () => {
  expect(validDate('2000-02-29', 'day')).toBe(true)
  expect(validDate('1900-02-29', 'day')).toBe(false)
  expect(validDate('1989-01', 'month')).toBe(true)
  expect(validDate('1989-01', 'day')).toBe(false)
  expect(validDate('1989', 'year')).toBe(true)
  expect(deriveYear('1989-01')).toBe(1989)
})

it('formats exhibition date ranges per MoDao in English and naturally in Chinese', () => {
  expect(formatExhibitionDates('2025-03-14', '2025-07-10', 'en')).toBe('March 14 – July 10, 2025')
  expect(formatExhibitionDates('2024-11-01', '2025-02-15', 'en')).toBe('November 1, 2024 – February 15, 2025')
  expect(formatExhibitionDates('2025-03-14', '2025-03-14', 'en')).toBe('March 14, 2025')
  expect(formatExhibitionDates('2025-03-14', undefined, 'en')).toBe('March 14, 2025')
  expect(formatExhibitionDates('2025-03-14', '2025-07-10', 'zh')).toBe('2025年3月14日 – 7月10日')
  expect(formatExhibitionDates('2024-11-01', '2025-02-15', 'zh')).toBe('2024年11月1日 – 2025年2月15日')
  expect(formatExhibitionDates('2025-03-14', '2025-03-14', 'zh')).toBe('2025年3月14日')
  expect(formatExhibitionDates('2025-03-14', undefined, 'zh')).toBe('2025年3月14日')
  expect(formatExhibitionDates('2025', undefined, 'en')).toBe('2025')
  expect(formatExhibitionDates(undefined, undefined, 'en')).toBe('')
})

it('combines article author and year into one byline value', () => {
  expect(articleByline('Zhao Chuan', '2004-05-01', 'en')).toEqual({ label: 'Author', value: 'Zhao Chuan, 2004' })
  expect(articleByline('赵川', '2004', 'zh')).toEqual({ label: '作者', value: '赵川, 2004' })
  expect(articleByline('Edward Lucie-Smith', '', 'en')).toEqual({ label: 'Author', value: 'Edward Lucie-Smith' })
  expect(articleByline('', '2025', 'en')).toEqual({ label: 'Year', value: '2025' })
  expect(articleByline('', '2025', 'zh')).toEqual({ label: '年份', value: '2025' })
  expect(articleByline('', '', 'en')).toBeNull()
})
