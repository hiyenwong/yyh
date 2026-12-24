const shownPattern = /\/(zh|en)\/preview\/(?:home|[a-zA-Z]+\/\d+)$/

// Switches the address of a preview to the other language, which the link holds a token for.
export function previewInLanguage(address: string, language: 'zh' | 'en'): string {
  const link = new URL(address, 'http://preview.invalid')
  const shown = link.pathname.match(shownPattern)?.[1]
  const other = link.searchParams.get('other')
  if (!shown || shown === language || !other) return address
  const swapped = new URLSearchParams({ token: other, other: link.searchParams.get('token') ?? '' })
  const path = link.pathname.replace(`/${shown}/preview/`, `/${language}/preview/`)
  const prefix = /^[a-z]+:/i.test(address) ? link.origin : ''
  return `${prefix}${path}?${swapped}`
}

export const shownPreviewLanguage = (address: string | undefined): 'zh' | 'en' | undefined => {
  if (!address) return undefined
  return new URL(address, 'http://preview.invalid').pathname.match(shownPattern)?.[1] as 'zh' | 'en' | undefined
}
