import type { ArchiveEntry } from './types'

// The portrait beside the figure works is not chosen by hand: it is this one of them, counted by display order.
export const portraitPlace = 5

// Works without a display order (all that are added now) come after the ordered ones, the earliest added first,
// so adding another work does not move the portrait.
export function portraitWork(entries: ArchiveEntry[]): ArchiveEntry | undefined {
  const order = (entry: ArchiveEntry) => entry.displayOrder ?? Number.MAX_SAFE_INTEGER
  return entries
    .filter((entry) => entry.type === 'artwork' && belongsToGroup(entry.genre ?? [], 'figure'))
    .sort((left, right) => order(left) - order(right)
      || (left.addedAt ?? '').localeCompare(right.addedAt ?? '') || left.slug.localeCompare(right.slug, 'en'))[portraitPlace - 1]
}

// The home page has a fixed number of places in each area. The page draws from these
// lists and the admin takes its limits from them, so the two cannot drift apart.
export const workSlots = {
  figure: ['figureOne', 'figureTwo', 'figureThree', 'figureFour'],
  abstract: ['abstractOne', 'abstractTwo', 'abstractThree', 'abstractFour', 'abstractFive'],
  landscape: ['landscapeOne', 'landscapeTwo', 'landscapeThree', 'landscapeFour', 'landscapeFive'],
}

export const exhibitionSlots = [
  { area: 'exhibitionOne', wide: true }, { area: 'exhibitionTwo', wide: true },
  { area: 'exhibitionThree' }, { area: 'exhibitionFour' }, { area: 'exhibitionFive' },
  { area: 'exhibitionSix' }, { area: 'exhibitionSeven', wide: true },
  { area: 'exhibitionEight' }, { area: 'exhibitionNine' },
]

export const literatureSlots = [
  { area: 'literatureOne', long: true, tone: 'dark' }, { area: 'literatureTwo' }, { area: 'literatureThree' },
  { area: 'literatureFour' }, { area: 'literatureFive', tone: 'gray' }, { area: 'literatureSix', long: true },
  { area: 'literatureSeven' }, { area: 'literatureEight' }, { area: 'literatureNine', tone: 'gray' },
  { area: 'literatureTen', long: true }, { area: 'literatureEleven', tone: 'dark' },
]

export type HomeGenre = keyof typeof workSlots
export type HomeWorkGroup = HomeGenre | 'other'
export const homeGenres = ['figure', 'abstract', 'landscape'] as const satisfies readonly HomeGenre[]
export const homeWorkGroups = [...homeGenres, 'other'] as const satisfies readonly HomeWorkGroup[]

export const homeWorkFields = {
  figure: 'figureWorks', abstract: 'abstractWorks', landscape: 'landscapeWorks', other: 'otherWorks',
} as const satisfies Record<HomeWorkGroup, string>

export const homeLimits = {
  figureWorks: workSlots.figure.length,
  abstractWorks: workSlots.abstract.length,
  landscapeWorks: workSlots.landscape.length,
  otherWorks: 4,
  featuredExhibitions: exhibitionSlots.length,
  quotes: literatureSlots.length,
} as const

export type HomeListField = keyof typeof homeLimits

export function belongsToGroup(genres: string[], group: HomeWorkGroup): boolean {
  return group === 'other' ? !homeGenres.some((genre) => genres.includes(genre)) : genres.includes(group)
}
