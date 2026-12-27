import { pageMetadata, siteBasePath, typeLabel } from '../../../../lib/content/metadata'
import { WorksCatalogueControls } from '../../../../components/archive/LiveFilters'
import { WorksPagination } from '../../../../components/archive/WorksPagination'
import { RestoreWorksScroll } from '../../../../components/archive/WorksScroll'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import {
  clampPage,
  formatWorkGenres,
  listWorks,
  pageSize,
  parseSort,
  queryString,
  resolvedYearRange,
  sizes,
  values,
  workYears,
  type SearchParams,
} from '../../../../lib/content/queries'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/works', typeLabel(locale, 'Works', '作品'))
}

export default async function Works({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<SearchParams>
}) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const state = await searchParams
  const archive = await getArchive(locale)
  const result = listWorks(archive.entries, state, locale)
  const perPage = pageSize(state)
  const totalPages = Math.max(1, Math.ceil(result.length / perPage))
  const page = clampPage(state, totalPages)
  const shown = result.slice((page - 1) * perPage, page * perPage)
  const route = `/${locale}/works`
  const sort = parseSort(state)
  const range = resolvedYearRange(state)
  const exactYear = range.from !== undefined && range.from === range.to ? range.from : undefined
  const years = workYears(archive.entries, exactYear)

  const selectedGenres = values(state, 'genre')
  const selectedMediums = values(state, 'medium')
  const selectedSupports = values(state, 'support')
  const selectedSizes = values(state, 'size')

  const normalizedState: SearchParams = {
    genre: selectedGenres,
    medium: selectedMediums,
    support: selectedSupports,
    size: selectedSizes,
    from: range.from?.toString(),
    to: range.to?.toString(),
    sort: sort === 'date-desc' ? undefined : sort,
    perPage: perPage === 20 ? undefined : String(perPage),
    page: page > 1 ? String(page) : undefined,
  }
  const viewerQuery = queryString(state, { page: page > 1 ? String(page) : undefined })

  const genres = formatWorkGenres(archive.terms.genre, locale)
  const mediums = archive.terms.medium
  const supports = archive.terms.support
  const sizeTerms = sizes.map((slug) => ({ slug, name: slug.toUpperCase() }))

  return (
    <section data-archive-page="works" className={styles.catalogue}>
      <RestoreWorksScroll />
      <h1 className="sr-only">{zh ? '作品' : 'Works'}</h1>
      <WorksCatalogueControls
        action={route}
        formAction={`${siteBasePath()}${route}`}
        zh={zh}
        initial={{
          genre: selectedGenres,
          medium: selectedMediums,
          support: selectedSupports,
          size: selectedSizes,
          from: range.from?.toString(),
          to: range.to?.toString(),
          sort,
          perPage,
        }}
        genres={genres}
        mediums={mediums}
        supports={supports}
        sizes={sizeTerms}
        years={years}
        includePerPageInput={result.length === 0}
      />
      <div className={styles.grid}>
        {shown.map((entry) => (
          <ArchiveCard
            key={entry.slug}
            entry={entry}
            locale={locale}
            href={`${route}/${entry.slug}${viewerQuery}`}
          />
        ))}
      </div>
      {!shown.length && <p>{zh ? '没有符合条件的作品。' : 'No works match these filters.'}</p>}
      <WorksPagination
        action={route}
        zh={zh}
        state={normalizedState}
        total={result.length}
        page={page}
        totalPages={totalPages}
        perPage={perPage}
      />
    </section>
  )
}
