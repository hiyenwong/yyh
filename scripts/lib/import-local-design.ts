import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Payload } from 'payload'
import { prototypeArchive } from '../../src/lib/content/prototype'
import { homeWorkFields } from '../../src/lib/content/home'
import type { ArchiveEntry, ArchiveImage } from '../../src/lib/content/types'

const collectionFor = {
  artwork: 'artworks',
  exhibition: 'exhibitions',
  article: 'articles',
  publication: 'publications',
  biography: 'biographyEvents',
} as const

function imageName(image: ArchiveImage): string {
  return image.url.split('/').at(-1) ?? ''
}

export function plainTextBody(paragraphs: string[]) {
  return {
    root: {
      type: 'root',
      children: paragraphs.map((text) => ({
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
        children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
      })),
      direction: null,
      format: '' as const,
      indent: 0,
      version: 1,
    },
  }
}

async function importImage(cms: Payload, en: ArchiveImage, zh: ArchiveImage): Promise<number> {
  const name = imageName(en)
  const filename = `modao-local-${name}.webp`
  const { docs: [existing] } = await cms.find({
    collection: 'media', where: { filename: { equals: filename } }, limit: 1, depth: 0,
  })
  if (existing) return existing.id
  const data = await readFile(join('tests/fixtures/prototype', `${name}.webp`))
  const doc = await cms.create({
    collection: 'media', locale: 'en',
    data: { alt: en.alt, gallerySection: en.section, credit: 'MoDao design export', copyright: 'Local demonstration only' },
    file: { data, mimetype: 'image/webp', name: filename, size: data.length },
  })
  await cms.update({
    collection: 'media', id: doc.id, locale: 'zh', data: { alt: zh.alt, gallerySection: zh.section },
  })
  return doc.id
}

export async function importLocalDesign(cms: Payload) {
  const en = prototypeArchive('en')
  const zh = prototypeArchive('zh')
  const localizedWorks = new Map(zh.entries.map((entry) => [entry.slug, entry]))
  const mediaIds = new Map<string, number>()
  const entryIds = new Map<string, number>()
  const genres = new Map<string, number>()
  let created = 0

  async function saveImage(image: ArchiveImage, translated: ArchiveImage): Promise<number> {
    const name = imageName(image)
    const id = mediaIds.get(name) ?? await importImage(cms, image, translated)
    mediaIds.set(name, id)
    return id
  }

  for (const term of en.terms.genre) {
    const { docs: [existing] } = await cms.find({
      collection: 'taxonomyTerms', where: { and: [{ kind: { equals: 'genre' } }, { slug: { equals: term.slug } }] },
      limit: 1, depth: 0,
    })
    if (existing) {
      genres.set(term.slug, existing.id)
      continue
    }
    const createdTerm = await cms.create({
      collection: 'taxonomyTerms', locale: 'en', data: { ...term, kind: 'genre' },
    })
    const translated = zh.terms.genre.find(({ slug }) => slug === term.slug)
    if (translated) await cms.update({
      collection: 'taxonomyTerms', id: createdTerm.id, locale: 'zh', data: { name: translated.name },
    })
    genres.set(term.slug, createdTerm.id)
  }

  async function saveEntry(entry: ArchiveEntry) {
    const localized = localizedWorks.get(entry.slug)
    if (!localized) throw new Error(`Missing Chinese sample: ${entry.slug}`)
    const collection = collectionFor[entry.type]
    const { docs: [existing] } = await cms.find({
      collection, where: { slug: { equals: entry.slug } }, limit: 1, depth: 0,
    })
    if (existing) {
      if (existing._status === 'published') entryIds.set(entry.slug, existing.id)
      return
    }
    const images: number[] = []
    for (const [index, image] of entry.images.entries()) {
      images.push(await saveImage(image, localized.images[index] ?? image))
    }
    const [first, ...remaining] = images
    const data = { title: entry.title, slug: entry.slug, summary: entry.summary }
    const genre = (entry.genre ?? []).flatMap((slug) => {
      const id = genres.get(slug)
      return id === undefined ? [] : [id]
    })
    const artworkIds = en.entries.flatMap((work) => {
      const id = work.type === 'artwork' ? entryIds.get(work.slug) : undefined
      return id === undefined ? [] : [id]
    })
    const options = { draft: true, locale: 'en' } as const

    const createDraft = async () => {
      switch (entry.type) {
        case 'artwork':
          return cms.create({ ...options, collection: 'artworks', data: { ...data, genre, images, displayOrder: entry.displayOrder } })
        case 'exhibition':
          return cms.create({ ...options, collection: 'exhibitions', data: {
            ...data, startDate: entry.date, endDate: entry.details?.[2], venue: entry.details?.[0],
            curators: entry.details?.[1], poster: first, gallery: remaining, artworks: artworkIds.slice(0, 8),
          } })
        case 'article':
          return cms.create({ ...options, collection: 'articles', data: {
            ...data, author: entry.author, type: entry.category === 'news' ? 'news' : 'literature',
          } })
        case 'publication':
          return cms.create({ ...options, collection: 'publications', data: { ...data, cover: first, gallery: remaining } })
        case 'biography':
          return cms.create({ ...options, collection: 'biographyEvents', data: {
            ...data, dateValue: entry.date, datePrecision: 'year',
          } })
      }
    }
    const doc = await createDraft()
    await cms.update({
      collection, id: doc.id, locale: 'zh', draft: true,
      data: {
        title: localized.title, summary: localized.summary,
        ...(entry.type === 'article' ? { author: localized.author } : {}),
        ...(entry.type === 'exhibition' ? { venue: localized.details?.[0], curators: localized.details?.[1] } : {}),
      },
    })
    await cms.update({ collection, id: doc.id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })
    entryIds.set(entry.slug, doc.id)
    created++
  }

  for (const entry of en.entries) await saveEntry(entry)

  const idsFor = (slugs: string[] = []) => slugs.flatMap((slug) => {
    const id = entryIds.get(slug)
    return id === undefined ? [] : [id]
  })
  async function saveQuotes(): Promise<number[]> {
    const ids: number[] = []
    for (const [index, quote] of (en.featuredQuotes ?? []).entries()) {
      const sourceArticle = entryIds.get(quote.key)
      const { docs: [existing] } = await cms.find({
        collection: 'quotes', where: { sourceArticle: { equals: sourceArticle ?? 0 } }, limit: 1, depth: 0,
      })
      if (existing) {
        ids.push(existing.id)
        continue
      }
      const translated = zh.featuredQuotes?.[index]
      const doc = await cms.create({
        collection: 'quotes', locale: 'en', draft: true, data: { text: quote.text, author: quote.author, sourceArticle },
      })
      await cms.update({
        collection: 'quotes', id: doc.id, locale: 'zh',
        data: { text: translated?.text, author: translated?.author, _status: 'published' },
      })
      ids.push(doc.id)
    }
    return ids
  }

  const portrait = en.portrait && zh.portrait && await saveImage(en.portrait, zh.portrait)
  const featuredPortrait = en.featuredPortrait && zh.featuredPortrait && await saveImage(en.featuredPortrait, zh.featuredPortrait)
  const photos: number[] = []
  for (const [index, image] of (en.aboutPhotos ?? []).entries()) {
    photos.push(await saveImage(image, zh.aboutPhotos?.[index] ?? image))
  }
  const logo = en.studioLogo && zh.studioLogo && await saveImage(en.studioLogo, zh.studioLogo)

  const home = await cms.findGlobal({ slug: 'homePage', depth: 0 })
  const hasWorks = Object.values(homeWorkFields).some((field) => home[field]?.length)
  if (!home.featuredArtwork || !hasWorks || !home.featuredPortrait || !home.featuredExhibitions?.length || !home.quotes?.length || !home.studioLogo) {
    await cms.updateGlobal({ slug: 'homePage', data: {
      featuredArtwork: home.featuredArtwork ?? entryIds.get(en.featured ?? ''),
      ...(!hasWorks && {
        figureWorks: idsFor(en.homeWorks?.figure), abstractWorks: idsFor(en.homeWorks?.abstract),
        landscapeWorks: idsFor(en.homeWorks?.landscape), otherWorks: idsFor(en.homeWorks?.other),
      }),
      featuredPortrait: home.featuredPortrait ?? featuredPortrait,
      featuredExhibitions: home.featuredExhibitions?.length ? home.featuredExhibitions : idsFor(en.featuredExhibitions),
      quotes: home.quotes?.length ? home.quotes : await saveQuotes(),
      studioLogo: home.studioLogo ?? logo,
      _status: 'published',
    } })
  }

  for (const [locale, info] of [['en', en], ['zh', zh]] as const) {
    const query = { locale, fallbackLocale: false, depth: 0 } as const
    const localizedHome = await cms.findGlobal({ slug: 'homePage', ...query })
    if (localizedHome.introduction == null || localizedHome.introduction === info.bioText) {
      await cms.updateGlobal({
        slug: 'homePage', locale, data: {
          introduction: info.homeIntro ?? info.intro,
          _status: 'published',
        },
      })
    }
    const about = await cms.findGlobal({ slug: 'aboutPage', ...query })
    if (about.biography == null || !about.photos?.length) {
      await cms.updateGlobal({
        slug: 'aboutPage', locale, data: {
          title: about.title ?? (locale === 'zh' ? '余友涵' : 'Yu Youhan'),
          biography: about.biography ?? (info.bioText ? plainTextBody([info.bioText]) : undefined),
          quote: about.quote ?? info.quote,
          portrait: about.portrait ?? portrait,
          photos: about.photos?.length ? about.photos : photos,
        },
      })
    }
  }
  return created
}
