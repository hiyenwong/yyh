import type { Locale } from '../../i18n/locale'
import type { Archive, ArchiveEntry, ArchiveImage } from './types'

const dimensions = {
  'studio-logo': [310, 106],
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
}

export function isPrototypeImage(name: string): boolean {
  return Object.hasOwn(dimensions, name)
}

export function prototypeArchive(locale: Locale): Archive {
  const local = (en: string, zh: string) => locale === 'zh' ? zh : en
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
  ]
  const bookImages = (section: string, names: (keyof typeof dimensions)[]) =>
    names.map((name) => ({ ...image(name, section), section }))
  const entries: ArchiveEntry[] = artworks.map(([slug, en, zh, genre], displayOrder) => ({
    type: 'artwork', slug, title: local(en, zh), date: '', displayOrder, genre: [genre], images: [image(slug, local(en, zh))],
  }))
  const exhibition = local('Youhan and Yu Youhan: Yu Youhan’s Early Experience and Late Style', '友涵与余友涵：余友涵的早期经验与晚期风格')
  const catalogue = local('Yu Youhan exhibition catalogue', '余友涵展览图录')
  entries.push(
    {
      type: 'exhibition', slug: 'early-experience-and-last-style', title: exhibition, date: '2025-03-14',
      details: [local('Shenzhen Art Museum', '深圳美术馆'), local('Liu Ding and Carol Yinghua Lu', '刘鼎、卢迎华'), '2025-07-10'],
      summary: local(
        'The exhibition follows the relationship between Yu Youhan’s early experiments and the visual language of his later work.',
        '展览梳理余友涵的早期绘画探索与晚期创作语言之间的联系。',
      ),
      images: [image('exhibition', exhibition), image('gallery', local('Installation view', '展览现场')),
        image('museum', local('Installation view', '展览现场'))],
    },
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
      type: 'publication', slug: 'exhibition-catalogue', title: catalogue, date: '',
      images: [
        image('publication', catalogue),
        ...bookImages(local('Unfold', '展开'), ['unfold-flat', 'unfold-standing']),
        ...bookImages(local('Contents', '目录'), ['contents-page']),
        ...bookImages(local('Inside Pages', '内页'), ['spread', 'spread-two', 'spread-three', 'spread-four', 'spread-five', 'spread-six']),
        ...bookImages(local('Closing Pages', '末页'), ['closing-page']),
        ...bookImages(local('Back Cover', '封底'), ['back-cover']),
      ],
    },
    {
      type: 'biography', slug: 'shanghai-1943', title: local('Born in Shanghai', '在上海出生'), date: '1943',
      summary: local('Yu Youhan was born on July 9 into a middle-class family in Shanghai. He was the fourth child and the first son of the household. His father, a native of Yangzhou, worked as a bank manager in Shanghai at the time. His mother, originally from Hunan, had studied at Fu Jen Catholic University in Beijing.', '余友涵于7月9日出生于上海，在家中排行第四，是家中的第一个儿子。父亲来自扬州，当时在上海担任银行经理。母亲来自湖南，曾在北京辅仁大学求学。'),
      images: [],
    },
    {
      type: 'biography', slug: 'nanjing-1947', date: '1947',
      title: local('An early memory of travel', '早年的旅行记忆'),
      summary: local('Yu Youhan took a train to Nanjing with his mother, marking his earliest memory of travelling.', '余友涵与母亲乘火车前往南京，这是他最早的旅行记忆。'),
      images: [],
    },
    {
      type: 'biography', slug: 'shanghai-1949', date: '1949',
      title: local('Shanghai streetscapes', '上海街景'),
      summary: local('Riding a tricycle with his parents, Yu Youhan turned from Route Doumer toward the gate of Xiangyang Park. This formed his earliest recollection of Shanghai’s streetscapes.', '余友涵随父母骑三轮车从杜美路转向襄阳公园门口，这成为他对上海街景最早的回忆。'),
      images: [],
    },
    {
      type: 'biography', slug: 'beijing-1973', date: '1973',
      title: local('Graduated from the Central Academy of Arts and Design', '毕业于中央工艺美术学院'),
      images: [],
    },
    {
      type: 'biography', slug: 'international-exhibitions-1993', date: '1993',
      title: local('Venice Biennale and the first Asia Pacific Triennial', '威尼斯双年展与首届亚太当代艺术三年展'),
      images: [],
    },
  )
  return {
    entries,
    featured: 'circle',
    featuredExhibitions: ['early-experience-and-last-style'],
    featuredQuotes: ['yu-youhan-and-his-mountains', 'early-experience-exhibition-note'],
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
    aboutPhotos: [
      image('portrait-archive', local('Photograph', '照片')),
      image('collection-study', local('Collection', '收藏')),
    ],
    quote: local('A sorrowful soul’s longing for beauty, this is my painting. — Yu Youhan', '一个忧伤的灵魂对美的向往，这就是我的绘画。——余友涵'),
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
