import { describe, expect, it } from 'vitest'
import { isSameQuote } from '../../scripts/lib/import-local-design'

const en = { text: 'A longing for beauty.', author: 'Yu Youhan' }
const zh = { text: '对美的向往。', author: '余友涵' }
const saved = { text: { en: en.text, zh: zh.text }, author: { en: en.author, zh: zh.author } }

describe('isSameQuote（HIY-127：导入脚本复用金句）', () => {
  it('中英正文与署名全部一致才复用', () => {
    expect(isSameQuote(saved, en, zh)).toBe(true)
  })

  it.each([
    ['英文正文', { ...saved, text: { ...saved.text, en: 'Another line.' } }],
    ['中文正文', { ...saved, text: { ...saved.text, zh: '另一句。' } }],
    ['英文署名', { ...saved, author: { ...saved.author, en: 'Someone else' } }],
    ['中文署名', { ...saved, author: { ...saved.author, zh: '佚名' } }],
    ['缺中文正文', { ...saved, text: { en: en.text } }],
    ['缺署名', { text: saved.text }],
  ])('%s 不同则不复用', (_case, record) => {
    expect(isSameQuote(record, en, zh)).toBe(false)
  })

  it('未署名：记录里的空值与素材里没有署名视为一致', () => {
    const record = { text: saved.text, author: { en: null, zh: '' } }
    expect(isSameQuote(record, { text: en.text }, { text: zh.text })).toBe(true)
  })

  it('素材没有中文版时，只复用同样没有中文的记录', () => {
    expect(isSameQuote(saved, en, undefined)).toBe(false)
    expect(isSameQuote({ text: { en: en.text }, author: { en: en.author } }, en, undefined)).toBe(true)
  })
})
