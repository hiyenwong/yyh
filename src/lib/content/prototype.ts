import type { Locale } from '../../i18n/locale'
import { formatExhibitionDates } from './dates'
import { entryHref, type Archive, type ArchiveEntry, type ArchiveImage, type RelatedExhibition, type RelatedPublication } from './types'
import { extractFourDigitYear } from './work-relations'

const dimensions = {
  'studio-logo': [310, 87],
  circle: [1389, 1400], abstract: [771, 900], 'circle-study': [1375, 1400],
  gold: [1058, 784], landscape: [1400, 1184], orchard: [1400, 1120], street: [1400, 1050],
  figure: [1030, 1400], 'figure-study': [961, 1200], 'figure-collage': [1200, 802], village: [1200, 1024], portrait: [1000, 1000], gallery: [560, 372], museum: [383, 221],
  publication: [1400, 1050], spread: [1400, 1050], exhibition: [913, 1400],
  'portrait-archive': [1200, 834], 'collection-study': [785, 1200],
  'unfold-flat': [1200, 900], 'unfold-standing': [1200, 900], 'contents-page': [1200, 900],
  'spread-two': [1200, 900], 'spread-three': [1200, 900], 'spread-four': [1200, 900],
  'spread-five': [1200, 900], 'spread-six': [1200, 900], 'closing-page': [1200, 900],
  'back-cover': [1200, 900],
  'landscape-study': [1395, 1400], blue: [1400, 598],
  'ink-figure-study': [1400, 931], 'dark-abstraction': [1165, 1400], 'studio-portrait': [1077, 1400],
  'multicolored-abstraction': [771, 900], 'hillside-landscape': [1400, 1121],
}

export function isPrototypeImage(name: string): boolean {
  return Object.hasOwn(dimensions, name)
}

export function prototypeArchive(locale: Locale, { includeTestExamples = true }: { includeTestExamples?: boolean } = {}): Archive {
  const local = (en: string, zh: string) => locale === 'zh' ? zh : en
  // A22 (HIY-65)：年表只显示年份与正文；示例事件以正文承载原摘要文字。
  const text = (value: string) => ({
    root: {
      type: 'root' as const, version: 1, direction: 'ltr' as const, format: '' as const, indent: 0,
      children: [{
        type: 'paragraph' as const, version: 1, children: [{ type: 'text' as const, version: 1, text: value, format: 0, detail: 0, mode: 'normal' as const, style: '' }],
      }],
    },
  })
  const image = (name: keyof typeof dimensions, alt: string): ArchiveImage => {
    const [width, height] = dimensions[name]
    return { url: `/api/prototype-image/${name}`, width, height, alt }
  }
  const artworks: [keyof typeof dimensions, string, string, string][] = [
    ['landscape-study', 'Landscape study', '风景习作', 'landscape'],
    ['blue', 'Blue composition', '蓝色构图', 'abstract'],
    ['abstract', 'Abstract painting', '抽象绘画', 'abstract'],
    ['landscape', 'Landscape', '风景', 'landscape'],
    ['circle', 'Circle', '圆', 'abstract'],
    ['figure-study', 'Figure study', '人物习作', 'figure'],
    ['figure-collage', 'Figure collage', '人物拼贴', 'figure'],
    ['figure', 'Figure painting', '人物绘画', 'figure'],
    ['circle-study', 'Circle study', '圆形构图', 'abstract'],
    ['gold', 'Abstract composition', '抽象构图', 'abstract'],
    ['village', 'Village study', '村景习作', 'landscape'],
    ['orchard', 'Trees', '树木', 'landscape'],
    ['street', 'Street scene', '街景', 'landscape'],
    ['ink-figure-study', 'Ink figure study', '水墨人物习作', 'figure'],
    ['dark-abstraction', 'Dark abstraction', '深色抽象', 'abstract'],
    ['multicolored-abstraction', 'Multicolored abstraction', '多彩抽象', 'abstract'],
    ['hillside-landscape', 'Hillside landscape', '山坡风景', 'landscape'],
  ]
  const bookImages = (section: string, names: (keyof typeof dimensions)[]) =>
    names.map((name) => ({ ...image(name, section), section }))
  const entries: ArchiveEntry[] = artworks.map(([slug, en, zh, genre], displayOrder) => ({
    type: 'artwork', slug, title: local(en, zh), date: '', displayOrder, genre: [genre], images: [image(slug, local(en, zh))],
  }))
  Object.assign(entries[0], { date: '1989-01', details: [local('acrylic on canvas', '布面丙烯')], dimensions: '90 × 90 cm' })
  const exhibition = local('Youhan and Yu Youhan: Yu Youhan’s Early Experience and Late Style', '友涵与余友涵：余友涵的早期经验与晚期风格')
  const originsExhibition = local('Oriental Origins & Evolution—A Journey of Chinese Abstract Art', '东方源流与演进——中国抽象艺术之旅')
  const cycleExhibition = local('Cycle · Freedom: Yu Youhan’s Abstract Works in the 1980s', '循环·自由：余友涵八十年代抽象作品展')
  const catalogue = local('Yu Youhan exhibition catalogue', '余友涵展览图录')
  const supplementBook = local('Yu Youhan Paintings, Supplement I', '余友涵画集·补编一')
  const exhibitionRecords: { entry: ArchiveEntry; summary: RelatedExhibition }[] = [
    {
      entry: {
        type: 'exhibition', slug: 'oriental-origins-and-evolution', title: originsExhibition, date: '2026-03-20',
        details: [local('Shenzhen International Museum of Art', '深圳国际美术馆'), local('Curatorial Team', '策展团队'), '2026-06-28'],
        metadata: [
          { label: local('Dates', '日期'), value: formatExhibitionDates('2026-03-20', '2026-06-28', locale) },
          { label: local('Venue', '场馆'), value: local('Shenzhen International Museum of Art, Shenzhen, China', '深圳国际美术馆，中国深圳') },
        ],
        location: [local('Shenzhen International Museum of Art', '深圳国际美术馆'), local('Shenzhen, China', '中国深圳')],
        summary: local(
          'A survey tracing the evolution of Chinese abstract painting and Yu Youhan’s contribution to the movement.',
          '展览系统梳理中国抽象绘画的演进脉络与余友涵在其中的创作探索。',
        ),
        images: [image('exhibition', originsExhibition), image('gallery', local('Installation view', '展览现场'))],
        related: ['landscape-study', 'circle'],
      },
      summary: {
        slug: 'oriental-origins-and-evolution', title: originsExhibition,
        venue: local('Shenzhen International Museum of Art', '深圳国际美术馆'),
        city: local('Shenzhen', '深圳'), country: local('China', '中国'),
        startDate: '2026-03-20', year: '2026',
      },
    },
    {
      entry: {
        type: 'exhibition', slug: 'early-experience-and-last-style', title: exhibition, date: '2025-03-14',
        details: [local('Shenzhen Art Museum', '深圳美术馆'), local('Liu Ding and Carol Yinghua Lu', '刘鼎、卢迎华'), '2025-07-10'],
        // Labelled like the CMS entries, so curators and dates are not shown as the venue.
        metadata: [
          { label: local('Curators', '策展人'), value: local('Liu Ding and Carol Yinghua Lu', '刘鼎、卢迎华') },
          { label: local('Dates', '日期'), value: formatExhibitionDates('2025-03-14', '2025-07-10', locale) },
          { label: local('Venue', '场馆'), value: local('Shenzhen Art Museum, Shenzhen, China', '深圳美术馆，中国深圳') },
        ],
        location: [local('Shenzhen Art Museum', '深圳美术馆'), local('Shenzhen, China', '中国深圳')],
        summary: local(
          'The exhibition follows the relationship between Yu Youhan’s early experiments and the visual language of his later work.',
          '展览梳理余友涵的早期绘画探索与晚期创作语言之间的联系。',
        ),
        images: [image('exhibition', exhibition), image('gallery', local('Installation view', '展览现场')),
          image('museum', local('Installation view', '展览现场'))],
        related: ['landscape-study', 'blue', 'abstract', 'landscape', 'circle', 'figure-study'],
      },
      summary: {
        slug: 'early-experience-and-last-style', title: exhibition,
        venue: local('Shenzhen Art Museum', '深圳美术馆'),
        city: local('Shenzhen', '深圳'), country: local('China', '中国'),
        startDate: '2025-03-14', year: '2025',
      },
    },
    {
      entry: {
        type: 'exhibition', slug: 'cycle-freedom-abstract-works', title: cycleExhibition, date: '2024-10-18',
        details: [local('Shanghai Contemporary Art Center', '上海当代艺术中心'), '', '2024-12-20'],
        metadata: [
          { label: local('Dates', '日期'), value: formatExhibitionDates('2024-10-18', '2024-12-20', locale) },
          { label: local('Venue', '场馆'), value: local('Shanghai Contemporary Art Center, Shanghai', '上海当代艺术中心，上海') },
        ],
        location: [local('Shanghai Contemporary Art Center', '上海当代艺术中心'), local('Shanghai', '上海')],
        summary: local(
          'Focused on the rhythmic circle paintings and abstract series created in Shanghai during the 1980s.',
          '聚焦余友涵二十世纪八十年代在上海创作的圆系列与抽象作品。',
        ),
        images: [image('exhibition', cycleExhibition), image('museum', local('Installation view', '展览现场'))],
        related: ['landscape-study', 'abstract'],
      },
      summary: {
        slug: 'cycle-freedom-abstract-works', title: cycleExhibition,
        venue: local('Shanghai Contemporary Art Center', '上海当代艺术中心'),
        city: local('Shanghai', '上海'),
        startDate: '2024-10-18', year: '2024',
      },
    },
  ]
  const publicationRecords: { entry: ArchiveEntry; summary: RelatedPublication }[] = [
    {
      entry: {
        type: 'publication', slug: 'yu-youhan-paintings-supplement-i', title: supplementBook, date: '2026-06-01',
        metadata: [
          { label: local('Publisher', '出版社'), value: local("Shanghai People's Fine Arts Publishing House", '上海人民美术出版社') },
          { label: local('Place', '出版地点'), value: local('Shanghai', '上海') },
          { label: local('Published', '出版日期'), value: '2026-06-01' },
        ],
        images: [image('publication', supplementBook)],
        related: ['landscape-study', 'circle'],
      },
      summary: {
        slug: 'yu-youhan-paintings-supplement-i', title: supplementBook,
        publisher: local("Shanghai People's Fine Arts Publishing House", '上海人民美术出版社'),
        place: local('Shanghai', '上海'),
        publishedAt: '2026-06-01', year: '2026',
      },
    },
    {
      entry: {
        type: 'publication', slug: 'exhibition-catalogue', title: catalogue, date: '2025-03-14',
        metadata: [
          { label: local('Publisher', '出版社'), value: local("Shanghai People's Fine Arts Publishing House", '上海人民美术出版社') },
          { label: local('Place', '出版地点'), value: local('Shanghai', '上海') },
          { label: local('Published', '出版日期'), value: '2025-03-14' },
        ],
        images: [
          image('publication', catalogue),
          ...bookImages(local('Unfold', '展开'), ['unfold-flat', 'unfold-standing']),
          ...bookImages(local('Contents', '目录'), ['contents-page']),
          ...bookImages(local('Inside Pages', '内页'), ['spread', 'spread-two', 'spread-three', 'spread-four', 'spread-five', 'spread-six']),
          ...bookImages(local('Closing Pages', '末页'), ['closing-page']),
          ...bookImages(local('Back Cover', '封底'), ['back-cover']),
        ],
        related: ['landscape-study', 'blue'],
      },
      summary: {
        slug: 'exhibition-catalogue', title: catalogue,
        publisher: local("Shanghai People's Fine Arts Publishing House", '上海人民美术出版社'),
        place: local('Shanghai', '上海'),
        publishedAt: '2025-03-14', year: '2025',
      },
    },
  ]
  entries.push(
    ...exhibitionRecords.map(({ entry }) => entry),
    {
      type: 'article', slug: 'early-experience-exhibition-note', category: 'news', date: '2025',
      title: local('Early experience and late style', '早期经验与晚期风格'),
      summary: local(
        'A Shenzhen Art Museum exhibition brings together the artist’s early landscapes, explorations in abstraction and later work.',
        '深圳美术馆展览呈现余友涵的早期风景画、抽象绘画探索与晚期创作。',
      ),
      images: [],
    },
    {
      type: 'article', slug: 'yu-youhan-and-his-mountains', category: 'literature', date: '2004',
      title: local('Yu Youhan and His Mountains', '余友涵和他的山'),
      author: local('Zhao Chuan', '赵川'),
      summary: local('In my eyes, one thing particular about Yu Youhan, who already achieved a lot in Chinese contemporary art history, is that Yu still endeavors to find the most appropriate expression mode to face the vicissitudes around the world.', '在我看来，余友涵的独特之处，在于他已在中国当代艺术史上取得诸多成就，依然在寻找最恰当的表达方式来面对周遭世界的变迁。'),
      images: [],
    },
    {
      type: 'article', slug: 'edward-lucie-smith-excerpt', category: 'literature', date: '',
      title: local('Edward Lucie-Smith on Yu Youhan', '爱德华·露西-史密斯论余友涵'),
      author: local('Edward Lucie-Smith', '爱德华·露西-史密斯'),
      summary: local(
        'When the story of the development of art in China since the end of the Cultural Revolution in 1976 is at last told in detail, Yu Youhan will occupy a central role in the narrative. There are, I think, several aspects of the explosive development of Chinese art during the past twenty-five years which are still very little understood in the West, and perhaps not fully understood within China itself.',
        '当人们终于详述自 1976 年文化大革命结束以来中国艺术的发展历程时，余友涵将在这段叙述中占据核心位置。我认为，中国艺术过去二十五年间迅猛发展的几个方面，西方至今仍鲜有了解，即使在中国或许也还没有得到充分理解。',
      ),
      images: [],
    },
    {
      type: 'article', slug: 'maximilian-leopold-langefeld-excerpt', category: 'literature', date: '',
      title: local('Maximilian Leopold Langefeld on political Pop', '马克西米利安·利奥波德·朗格费尔德论政治波普'),
      author: local('Maximilian Leopold Langefeld', '马克西米利安·利奥波德·朗格费尔德'),
      summary: local(
        '…the artist gives birth to a contemporary form of history painting, or rather an anti-history painting, in the style of Political Pop that refashions the cultural memory of China’s past.',
        '……艺术家以政治波普的方式创造出一种当代历史画，或者说反历史画，重塑了人们对中国往昔的文化记忆。',
      ),
      images: [],
    },
    ...publicationRecords.map(({ entry }) => entry),
    {
      type: 'biography', slug: 'shanghai-1943', title: local('Born in Shanghai', '在上海出生'), date: '1943',
      body: text(local('Yu Youhan was born on July 9 into a middle-class family in Shanghai. He was the fourth child and the first son of the household. His father, a native of Yangzhou, worked as a bank manager in Shanghai at the time. His mother, originally from Hunan, had studied at Fu Jen Catholic University in Beijing.', '余友涵于7月9日出生于上海，在家中排行第四，是家中的第一个儿子。父亲来自扬州，当时在上海担任银行经理。母亲来自湖南，曾在北京辅仁大学求学。')),
      images: [],
    },
    {
      type: 'biography', slug: 'nanjing-1947', date: '1947',
      title: local('An early memory of travel', '早年的旅行记忆'),
      body: text(local('Yu Youhan took a train to Nanjing with his mother, marking his earliest memory of travelling.', '余友涵与母亲乘火车前往南京，这是他最早的旅行记忆。')),
      images: [],
    },
    {
      type: 'biography', slug: 'shanghai-1949', date: '1949',
      title: local('Shanghai streetscapes', '上海街景'),
      body: text(local('Riding a tricycle with his parents, Yu Youhan turned from Route Doumer toward the gate of Xiangyang Park. This formed his earliest recollection of Shanghai’s streetscapes.', '余友涵随父母骑三轮车从杜美路转向襄阳公园门口，这成为他对上海街景最早的回忆。')),
      images: [],
    },
    {
      type: 'biography', slug: 'beijing-1973', date: '1973',
      title: local('Graduated from the Central Academy of Arts and Design', '毕业于中央工艺美术学院'),
      body: text(local('Graduated from the Central Academy of Arts and Design.', '毕业于中央工艺美术学院。')),
      images: [],
    },
    {
      type: 'biography', slug: 'international-exhibitions-1993', date: '1993',
      title: local('Venice Biennale and the first Asia Pacific Triennial', '威尼斯双年展与首届亚太当代艺术三年展'),
      body: text(local('Venice Biennale and the first Asia Pacific Triennial.', '威尼斯双年展与首届亚太当代艺术三年展。')),
      images: [],
    },
  )
  if (includeTestExamples) {
    // Exactly 21 fixture works cross the 20/40 page-size boundary. These records
    // never enter the local-design import (which passes includeTestExamples:false).
    for (let index = 0; index < 4; index++) entries.push({
      type: 'artwork', slug: `test-pagination-${index + 1}`,
      title: local(`ZZ pagination test work ${index + 1}`, `ZZ 分页测试作品 ${index + 1}`),
      date: '', genre: ['figure'], area: [0, 10, 10, undefined][index],
      images: [image('blue', local('Pagination test artwork', '分页测试作品'))],
    })
    // Test-only overflow example exercises yearly expansion without inventing archive dates.
    entries.push({ type: 'article', slug: 'test-undated-literature', category: 'literature', date: '', title: local('Additional undated literature (test fixture)', '未标年文献（测试样例）'), images: [] })
    entries.push({
      type: 'exhibition', slug: 'test-overflow-exhibition', date: '', title: local('Overflow exhibition (test fixture)', '长正文展览（测试样例）'),
      body: { root: { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children: Array.from({ length: 12 }, (_, index) => ({
        type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text: local(`Test paragraph ${index + 1}: Exhibition body text demonstrates eight-line expansion.`, `测试段落 ${index + 1}：用于验证完整正文默认八行与展开行为。`), format: 0, detail: 0, mode: 'normal', style: '' }],
      })) } },
      images: [image('exhibition', 'Test poster'), image('gallery', 'Test view 1'), image('museum', 'Test view 2')],
      related: ['landscape-study'],
    })
  }
  const exhibitionSummaryBySlug = new Map(exhibitionRecords.map(({ entry, summary }) => [entry.slug, summary]))
  const publicationSummaryBySlug = new Map(publicationRecords.map(({ entry, summary }) => [entry.slug, summary]))
  for (const entry of entries) {
    if (entry.type !== 'artwork') continue
    const relatedExhibitions: RelatedExhibition[] = entries.flatMap((candidate) => {
      if (candidate.type !== 'exhibition' || !(candidate.related ?? []).includes(entry.slug)) return []
      const mapped = exhibitionSummaryBySlug.get(candidate.slug)
      if (mapped) return [mapped]
      const startDate = candidate.date || undefined
      return [{ slug: candidate.slug, title: candidate.title, startDate, year: extractFourDigitYear(startDate) }]
    })
    const relatedPublications: RelatedPublication[] = entries.flatMap((candidate) => {
      if (candidate.type !== 'publication' || !(candidate.related ?? []).includes(entry.slug)) return []
      const mapped = publicationSummaryBySlug.get(candidate.slug)
      if (mapped) return [mapped]
      const publishedAt = candidate.date || undefined
      return [{ slug: candidate.slug, title: candidate.title, publishedAt, year: extractFourDigitYear(publishedAt) }]
    })
    entry.relatedExhibitions = relatedExhibitions
    entry.relatedPublications = relatedPublications
  }
  return {
    entries,
    featured: 'circle',
    homeWorks: {
      figure: ['figure-study', 'ink-figure-study', 'figure', 'figure-collage'],
      abstract: ['circle', 'dark-abstraction', 'multicolored-abstraction', 'circle-study', 'gold'],
      landscape: ['village', 'hillside-landscape', 'street', 'landscape', 'orchard'],
      other: [],
    },
    featuredPortrait: image('studio-portrait', local('Yu Youhan studio portrait', '余友涵工作室照片')),
    featuredExhibitions: ['early-experience-and-last-style'],
    featuredQuotes: ['edward-lucie-smith-excerpt', 'maximilian-leopold-langefeld-excerpt'].flatMap((slug) => {
      const article = entries.find((entry) => entry.type === 'article' && entry.slug === slug)
      return article?.summary
        ? [{ key: slug, text: article.summary, author: article.author, href: entryHref(locale, article) }]
        : []
    }),
    homeIntro: local(
      'Graduated from Beijing Central Institute of Art and Design. From 1973 to 2003, he taught at Shanghai Institute of Art and Design. Before his death, he lived and worked in Shanghai. Yu Youhan is one of the first batch of contemporary Chinese artists to gain international recognition after the reform and opening up. He was a representative artist of abstract art and political pop art during the avant-garde art movement in China in the 1980s and 1990s.',
      '毕业于北京中央工艺美术学院。1973 年至 2003 年，他在上海工艺美术学校任教，此后在上海生活和创作。余友涵是改革开放后最早获得国际关注的中国当代艺术家之一，也是中国二十世纪八九十年代前卫艺术运动中抽象艺术与政治波普的代表人物。',
    ),
    briefYear: '1943–2023',
    intro: local(
      'Yu Youhan (1943–2023) was a Shanghai artist whose work moved between landscape, abstraction and political Pop.',
      '余友涵（1943–2023）是上海艺术家，创作横跨风景、抽象与政治波普。',
    ),
    bioText: local(
      'Born in Shanghai in 1943, Yu Youhan graduated from the Central Academy of Arts and Design in Beijing in 1973. He taught in Shanghai and explored Impressionist and Post-Impressionist approaches to landscape. From the 1980s onward, his paintings moved through circles, abstraction and political Pop. He participated in the 1993 Venice Biennale and the first Asia Pacific Triennial, and in the 1994 São Paulo Biennial.',
      '余友涵于1943年出生于上海，1973年毕业于北京中央工艺美术学院，之后在上海任教。他早年从印象派与后印象派的风景画入手，1980年代以来创作涵盖圆系列、抽象绘画和政治波普。他曾参加1993年威尼斯双年展、首届亚太当代艺术三年展和1994年圣保罗双年展。',
    ),
    portrait: image('portrait', local('Yu Youhan in his studio', '工作室中的余友涵')),
    studioLogo: image('studio-logo', local('Yu Youhan Studio', '余友涵工作室')),
    aboutPhotos: [image('portrait-archive', local('Yu Youhan photographed in his studio archive', '余友涵工作室档案照片'))],
    collectionPhotos: [image('collection-study', local('Study work from the collection', '余友涵收藏习作'))],
    aboutQuotes: [{
      key: 'about-quote',
      text: local('A sorrowful soul’s longing for beauty, this is my painting.', '一个忧伤的灵魂对美的向往，这就是我的绘画。'),
      author: local('Yu Youhan', '余友涵'),
    }],
    terms: {
      genre: [
        { name: local('Figure', '人物'), slug: 'figure' },
        { name: local('Abstract', '抽象'), slug: 'abstract' },
        { name: local('Landscape', '风景'), slug: 'landscape' },
      ],
      medium: [], support: [],
    },
  }
}
