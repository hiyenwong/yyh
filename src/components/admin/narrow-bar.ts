// The sticky area of an edit page on a phone, measured. Pure DOM: no React, so a drawer is measured on its own.
const GAP = 8
// Less room than this under the sticky area and the note and the actions scroll with the page.
const ROOM = 160
const NARROW = '(max-width: 767px)'
const actions = '.form-submit, #take-over, .doc-controls__popup'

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
