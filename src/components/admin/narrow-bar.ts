// The sticky area of an edit page on a phone, measured. Pure DOM: no React, so a drawer is measured on its own.
const GAP = 8
// Less room than this under the sticky area and the note and the actions scroll with the page.
const ROOM = 160
const NARROW = '(max-width: 767px)'
const actions = '.form-submit, #take-over, .doc-controls__popup'
// Payload scrolls a freshly added or duplicated array row into view with a fixed 100px offset
// (scrollToID in @payloadcms/ui). On a phone the sticky area is taller than that, so the row's
// heading would slide under it; the measured offset replaces the fixed one.
const ROW_SCROLL_OFFSET = 100
const rowScrollId = /^scroll-.+-row-\d+$/

// The row a scrollBy({top}) with Payload's fixed offset was aimed at, as an id: the row whose top
// edge sits exactly ROW_SCROLL_OFFSET below where the scroll would leave it.
export function findScrollRow(entries: { id: string; top: number }[], top: number): string | null {
  const expected = top + ROW_SCROLL_OFFSET
  let found: string | null = null
  for (const entry of entries) {
    if (rowScrollId.test(entry.id) && Math.abs(entry.top - expected) <= 1) found = entry.id
  }
  return found
}

// What a row scroll becomes with the measured sticky offset: the row's heading stops GAP below the
// sticky area. Nothing else about the scroll changes. Null: pass the scroll through untouched.
export function adjustedRowScroll(options: ScrollToOptions, offset: number, rowTop: number): ScrollToOptions | null {
  if (typeof options.top !== 'number' || !Number.isFinite(options.top) || typeof options.left === 'number') return null
  if (offset === ROW_SCROLL_OFFSET) return null
  return { ...options, top: rowTop - offset }
}

let arrayScrollWatched = false
function watchArrayScroll(): void {
  if (arrayScrollWatched) return
  arrayScrollWatched = true
  const original = window.scrollBy.bind(window)
  window.scrollBy = ((options?: ScrollToOptions | number, y?: number) => {
    const narrow = window.matchMedia(NARROW).matches
    if (narrow && typeof options === 'object' && options !== null) {
      const offset = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--jump-offset')) || 0
      const entries = [...document.querySelectorAll<HTMLElement>('[id^="scroll-"]')]
        .filter((element) => rowScrollId.test(element.id))
        .map((element) => ({ id: element.id, top: element.getBoundingClientRect().top }))
      const id = findScrollRow(entries, options.top ?? 0)
      const row = id ? document.getElementById(id) : null
      const adjusted = row ? adjustedRowScroll(options, offset, row.getBoundingClientRect().top) : null
      if (adjusted) return original(adjusted)
    }
    return typeof options === 'number' ? original(options, y ?? 0) : original(options)
  }) as typeof window.scrollBy
}

const properties = ['--bar-top', '--bar-height'] as const

// Watches one action area. Returns what stops it.
export function watchBar(bar: HTMLElement): () => void {
  const form = bar.closest('form')
  if (!form) return () => undefined
  const scroller = bar.closest<HTMLElement>('.drawer__content-children') ?? document.documentElement
  const media = window.matchMedia(NARROW)
  const measure = () => {
    for (const name of properties) form.style.removeProperty(name)
    scroller.style.removeProperty('--jump-offset')
    form.removeAttribute('data-bar-flow')
    if (!media.matches) return
    // What stays when the page scrolls: from the public-at-once note if there is one, else from the first action.
    const note = bar.querySelector('.yyh-immediate')
    const kept = note ? [note] : [...bar.querySelectorAll(actions)]
    if (!kept.length) return
    const keptTop = Math.min(...kept.map((element) => element.getBoundingClientRect().top))
    const box = bar.getBoundingClientRect()
    const hidden = Math.max(0, keptTop - box.top - GAP)
    const height = box.height - hidden
    const isFlow = scroller.clientHeight - height < ROOM
    form.toggleAttribute('data-bar-flow', isFlow)
    form.style.setProperty('--bar-top', `${-hidden}px`)
    form.style.setProperty('--bar-height', `${isFlow ? 0 : height}px`)
    scroller.style.setProperty('--jump-offset', `${(isFlow ? 0 : Math.ceil(height)) + GAP}px`)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(bar)
  window.addEventListener('resize', measure)
  media.addEventListener('change', measure)
  measure()
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', measure)
    media.removeEventListener('change', measure)
    for (const name of properties) form.style.removeProperty(name)
    scroller.style.removeProperty('--jump-offset')
    form.removeAttribute('data-bar-flow')
  }
}

// Watches every action area on the page, now and as drawers and pages come and go.
export function watchAllBars(): () => void {
  watchArrayScroll()
  const watched = new Map<Element, () => void>()
  const scan = () => {
    for (const [bar, stop] of watched) {
      if (!bar.isConnected) { stop(); watched.delete(bar) }
    }
    document.querySelectorAll<HTMLElement>('.doc-controls__controls-wrapper').forEach((bar) => {
      if (!watched.has(bar)) watched.set(bar, watchBar(bar))
    })
  }
  const observer = new MutationObserver(scan)
  observer.observe(document.body, { childList: true, subtree: true })
  scan()
  return () => {
    observer.disconnect()
    for (const stop of watched.values()) stop()
    watched.clear()
  }
}

// Brings a field to the sticky area's edge on a phone: its label 8px under it. Elsewhere the field is centred.
export function scrollToField(target: HTMLElement, input: HTMLElement | null): void {
  const isNarrow = window.matchMedia(NARROW).matches
  if (isNarrow) (target.closest<HTMLElement>('.field-type') ?? target).scrollIntoView({ block: 'start' })
  else target.scrollIntoView({ block: 'center' })
  ;(input ?? target).focus({ preventScroll: isNarrow })
}
