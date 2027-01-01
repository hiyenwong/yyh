export function normalizeSlug(value: string): string {
  return value.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// HIY-67 (A07) address rules. Pure functions, not wired into any collection yet: the caller
// passes "taken", the addresses of every other record of the same collection (of the same kind
// for taxonomy terms). That means the main rows AND the latest drafts: a draft save writes only
// to the versions table, so neither alone is complete. The unique index stays the final guard against two saves picking one address at once.

type Title = string | null | undefined
type RandomSuffix = () => string

export type SlugSource = {
  titleEn?: Title
  titleZh?: Title
  // A year, or a stored date that starts with one ('1993', '1993-05-01', an ISO timestamp).
  date?: string | number | null
  taken?: Iterable<string>
  randomSuffix?: RandomSuffix
}

export type SlugRequest = SlugSource & {
  // What the editor typed into the address field, if anything.
  manual?: Title
  // The address the record already has.
  current?: Title
  // Whether any language has ever been published.
  published?: boolean
}

export type SlugResult = { ok: true; slug: string } | { ok: false; error: 'invalid' | 'taken' | 'locked' }

const shortRandom: RandomSuffix = () => crypto.randomUUID().slice(0, 8)

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

// A title without a Latin letter (Chinese only, or only digits) makes no readable address.
function titleSlug(title: Title): string {
  const slug = normalizeSlug(title ?? '')
  return /[a-z]/.test(slug) ? slug : ''
}

function numbered(base: string, taken: Set<string>): string {
  let slug = base
  for (let next = 2; taken.has(slug); next += 1) slug = `${base}-${next}`
  return slug
}

// "1993-1", "1993-2", ... Counts on from the highest one, so a deleted record's address in the
// middle of a year is not handed to another record. Four digits at most: a copy suffix that
// happens to be all digits is eight long.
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

// English title, else the Latin text of the Chinese one, else the year, else random.
export function generateSlug({ titleEn, titleZh, date, taken, randomSuffix = shortRandom }: SlugSource): string {
  const used = new Set(taken)
  const base = titleSlug(titleEn) || titleSlug(titleZh)
  if (base) return numbered(base, used)
  const year = /^(\d{4})(?!\d)/.exec(String(date ?? ''))?.[1]
  return year ? yearSlug(year, used) : freeRandom('', used, randomSuffix)
}

// An existing address never follows the title. A typed one is taken as it is or refused, never
// renumbered, and after the first publication it cannot change at all.
export function resolveSlug({ manual, current, published = false, ...source }: SlugRequest): SlugResult {
  const typed = manual?.trim()
  if (current && (!typed || typed === current)) return { ok: true, slug: current }
  if (!typed) return { ok: true, slug: generateSlug(source) }
  if (current && published) return { ok: false, error: 'locked' }
  if (!isValidSlug(typed)) return { ok: false, error: 'invalid' }
  if (new Set(source.taken).has(typed)) return { ok: false, error: 'taken' }
  return { ok: true, slug: typed }
}

// A copy always gets a random suffix, as the collections do today.
export function duplicateSlug(source: string, taken?: Iterable<string>, randomSuffix: RandomSuffix = shortRandom): string {
  return freeRandom(source ? `${source}-` : '', new Set(taken), randomSuffix)
}
