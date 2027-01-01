import { homeGenres } from './home'

export function normalizeSlug(value: string): string {
  return value.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// HIY-67 (A07) address rules, DC-003 and DC-013. Pure functions, not wired into any collection
// yet, so nothing here is enforced on the server until it is.

type Title = string | null | undefined
type RandomSuffix = () => string

// The addresses of every OTHER record of the same collection (of the same kind for taxonomy
// terms). Both are required: a draft save writes only to the versions table, so neither alone
// is complete. A collection without drafts passes an empty latestDrafts. The unique index stays
// the final guard against two saves picking one address at once.
export type TakenSlugs = { main: Iterable<string>; latestDrafts: Iterable<string> }

export type SlugSource = {
  titleEn?: Title
  titleZh?: Title
  // A year, or a stored date that starts with one ('1993', '1993-05-01', an ISO timestamp).
  date?: string | number | null
  // The stored kind of a taxonomy term. Required for terms: it selects their year (a term has
  // no date, so the creation year stands in) and applies the genre lock.
  termKind?: string | null
  // When the term was saved, as a timestamp with its zone. Left out for a new one, which counts
  // as now.
  createdAt?: string | null
  // The collection slug. Required for biography events, whose addresses are page anchors.
  collection?: string
  taken: TakenSlugs
  randomSuffix?: RandomSuffix
}

export type SlugRequest = SlugSource & {
  // What the editor typed into the address field, if anything.
  manual?: Title
  // The address the record already has.
  current?: Title
  // Whether any language has ever been published.
  published?: boolean
  // The editor asks for a new address from the present title and date.
  regenerate?: boolean
}

export type SlugResult = { ok: true; slug: string } | { ok: false; error: 'invalid' | 'reserved' | 'taken' | 'locked' }

const shortRandom: RandomSuffix = () => crypto.randomUUID().slice(0, 8)

// NFKD leaves these whole, so normalizeSlug alone would drop them.
const transliterations: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', þ: 'th' }

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

// A title without a Latin letter (Chinese only, or only digits) makes no readable address.
function titleSlug(title: Title): string {
  const plain = (title ?? '').normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
  const slug = normalizeSlug(plain.replace(/[ßæœøđłþ]/g, (letter) => transliterations[letter]))
  return /[a-z]/.test(slug) ? slug : ''
}

// The home page, the work filters and their order name these genres in code.
function isCodeReferenced(termKind: Title, slug: string): boolean {
  return termKind === 'genre' && (homeGenres as readonly string[]).includes(slug)
}

// Whether a stored term may be deleted or saved with this change of kind. A genre the code
// names keeps both; its address is locked by resolveSlug.
export function allowsTermChange(stored: { kind: string; slug: string }, change: 'delete' | { kind?: string | null }): boolean {
  if (!isCodeReferenced(stored.kind, stored.slug)) return true
  return change !== 'delete' && (change.kind === undefined || change.kind === stored.kind)
}

// "#content" is the skip link's target, and a biography event's address is its timeline anchor.
function reservedSlugs(collection: string | undefined): string[] {
  return collection === 'biographyEvents' ? ['content'] : []
}

function allTaken({ main, latestDrafts }: TakenSlugs): Set<string> {
  return new Set([...main, ...latestDrafts])
}

function numbered(base: string, taken: Set<string>): string {
  let slug = base
  for (let next = 2; taken.has(slug); next += 1) slug = `${base}-${next}`
  return slug
}

// "1993-1", "1993-2", ... Counts on from the highest one in use, so a gap is never refilled.
// Deleting the highest one frees it for the next record: accepted in DC-013, no table for it.
// Four digits at most: a copy suffix that happens to be all digits is eight long.
function yearSlug(year: string, taken: Set<string>): string {
  const pattern = new RegExp(`^${year}-(\\d{1,4})$`)
  let next = 1
  for (const slug of taken) next = Math.max(next, Number(pattern.exec(slug)?.[1] ?? 0) + 1)
  while (taken.has(`${year}-${next}`)) next += 1
  return `${year}-${next}`
}

function freeRandom(prefix: string, taken: Set<string>, randomSuffix: RandomSuffix): string {
  let slug = prefix + randomSuffix()
  while (taken.has(slug)) slug = prefix + randomSuffix()
  return slug
}

// The studio's clock is Beijing time (UTC+8, no summer time): a term saved in the first eight
// hours of a year belongs to that year, not to the one still running in UTC.
function beijingYear(timestamp: string | null | undefined): number {
  return new Date((timestamp ? Date.parse(timestamp) : Date.now()) + 8 * 60 * 60 * 1000).getUTCFullYear()
}

// English title, else the Latin text of the Chinese one, else year and number, else (no year) a
// temporary random one, which the editor can regenerate once the date is filled in.
export function generateSlug({ titleEn, titleZh, date, termKind, createdAt, collection, taken, randomSuffix = shortRandom }: SlugSource): string {
  const used = new Set([...allTaken(taken), ...reservedSlugs(collection)])
  const base = titleSlug(titleEn) || titleSlug(titleZh)
  if (base) return numbered(base, used)
  const year = /^(\d{4})(?!\d)/.exec(String((termKind ? beijingYear(createdAt) : date) ?? ''))?.[1]
  return year ? yearSlug(year, used) : freeRandom('', used, randomSuffix)
}

// An existing address never follows the title by itself. A typed one is taken as it is or
// refused, never renumbered. After the first publication, and for a genre the code names,
// it cannot change at all.
export function resolveSlug({ manual, current, published = false, regenerate = false, ...source }: SlugRequest): SlugResult {
  const typed = manual?.trim()
  if (current) {
    if (!regenerate && (!typed || typed === current)) return { ok: true, slug: current }
    if (published || isCodeReferenced(source.termKind, current)) return { ok: false, error: 'locked' }
  }
  if (regenerate || !typed) return { ok: true, slug: generateSlug(source) }
  if (!isValidSlug(typed)) return { ok: false, error: 'invalid' }
  if (reservedSlugs(source.collection).includes(typed)) return { ok: false, error: 'reserved' }
  if (allTaken(source.taken).has(typed)) return { ok: false, error: 'taken' }
  return { ok: true, slug: typed }
}

// A copy always gets a random suffix, as the collections do today.
export function duplicateSlug(source: string, taken: TakenSlugs, randomSuffix: RandomSuffix = shortRandom): string {
  return freeRandom(source ? `${source}-` : '', allTaken(taken), randomSuffix)
}
