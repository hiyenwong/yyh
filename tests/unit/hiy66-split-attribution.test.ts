import { describe, expect, it } from 'vitest'
import { splitAttribution } from '../../src/migrations/20270101_203132_hiy66_about_sections'

// 评审 L236 对抗性自查：表驱动覆盖破折号变体、引号、首尾空白/换行、空值组合。
describe('splitAttribution (frozen migration helper)', () => {
  it.each([
    // [input, expected text, expected author]
    ['A sorrowful soul’s longing for beauty, this is my painting. — Yu Youhan', 'A sorrowful soul’s longing for beauty, this is my painting.', 'Yu Youhan'],
    ['一个忧伤的灵魂对美的向往，这就是我的绘画。——余友涵', '一个忧伤的灵魂对美的向往，这就是我的绘画。', '余友涵'],
    // L236：正文内部破折号 + 真实署名 —— 只剥最后一次。
    ['Painting — like life — is beautiful. — Artist', 'Painting — like life — is beautiful.', 'Artist'],
    ['绘画——如生命——是美丽的。——余友涵', '绘画——如生命——是美丽的。', '余友涵'],
    // 内部破折号但无署名：句读终止的尾部按正文处理，不剥。
    ['Painting — like life — is beautiful.', 'Painting — like life — is beautiful.', ''],
    // 等长区间（年份）不剥。
    ['1943–2023', '1943–2023', ''],
    // 引号与嵌套标点保留。
    ['“Quoted — inside.” — Critic', '“Quoted — inside.”', 'Critic'],
    // 首尾空白与换行。
    ['  Text body. — Author\n', 'Text body.', 'Author'],
    ['\n一个忧伤的灵魂对美的向往，这就是我的绘画。——余友涵  ', '一个忧伤的灵魂对美的向往，这就是我的绘画。', '余友涵'],
    // 空值与退化输入。
    ['', '', ''],
    ['   ', '', ''],
    ['—', '—', ''],
    ['Text——', 'Text——', ''],
    ['——余友涵', '——余友涵', ''],
    // 署名过长（>40 字符）按正文处理。
    ['Short text. — This author name is way too long to be a real attribution suffix', 'Short text. — This author name is way too long to be a real attribution suffix', ''],
    // 正文不短于署名时不剥（避免 "A — B" 歧义误伤）。
    [' Life. — Death', 'Life. — Death', ''],
  ])('splitAttribution(%j) -> {%j, %j}', (input, text, author) => {
    expect(splitAttribution(input)).toEqual({ text, author })
  })

  it('is stable under a second call on its own output (no double strip)', () => {
    const once = splitAttribution('Painting — like life — is beautiful. — Artist')
    expect(once).toEqual({ text: 'Painting — like life — is beautiful.', author: 'Artist' })
    // 已剥过署名的文本再次剥离必须原样返回（迁移多处依赖此不变式）。
    expect(splitAttribution(once.text)).toEqual({ text: once.text, author: '' })
  })
})
