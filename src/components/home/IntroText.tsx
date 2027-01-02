'use client'

import { useEffect, useRef } from 'react'

/** The intro paragraph: ends in an ellipsis where the stylesheet gives its card less height than the text needs. */
export function IntroText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    const paragraph = ref.current
    // The hero section: it changes size with the viewport, never with the clamp set here.
    const section = paragraph?.parentElement?.parentElement
    if (!paragraph || !section) return
    const clamp = () => {
      paragraph.style.removeProperty('--intro-lines')
      const { overflowY, lineHeight } = getComputedStyle(paragraph)
      // Only where the stylesheet cuts it: elsewhere tall glyphs can overflow by a pixel without anything being hidden.
      if (overflowY !== 'hidden' || paragraph.scrollHeight <= paragraph.clientHeight) return
      // clientHeight is a whole number, so allow a pixel before dropping a line.
      const lines = Math.floor((paragraph.clientHeight + 1) / parseFloat(lineHeight))
      // Only the count is set here. The stylesheet applies it inside its media query, so printing shows the full text.
      paragraph.style.setProperty('--intro-lines', String(Math.max(1, lines)))
    }
    const observer = new ResizeObserver(clamp)
    observer.observe(section)
    document.fonts.ready.then(clamp)
    return () => observer.disconnect()
  }, [text])

  return <p ref={ref}>{text}</p>
}
