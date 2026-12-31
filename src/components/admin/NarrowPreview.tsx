'use client'

import { useLivePreviewContext, useTranslation } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'
import { adminMessage } from '../../i18n/admin'

const PHONE_OR_TABLET = '(max-width: 1024px)'
const PREFERENCE = /\/payload-preferences\/global-homePage/

// The home page on a phone or a tablet: it opens on the form, not on a preview that covers all of it, and
// the switch carries words. Payload keeps the switch per account, so what is done here is never saved:
// a phone must not change what the same account sees on a desktop.
export function NarrowPreview() {
  const { isLivePreviewing, setIsLivePreviewing } = useLivePreviewContext()
  const { i18n } = useTranslation()
  const ui = i18n.language
  const isFirst = useRef(true)

  useEffect(() => {
    const media = window.matchMedia(PHONE_OR_TABLET)
    // Preference writes are batched by Payload. A narrow-screen update can reach
    // fetch only after the viewport has widened, before this page unmounts.
    // Keep that page session transient until a fresh desktop page opens.
    let wasNarrow = media.matches
    const rememberNarrow = () => { wasNarrow ||= media.matches }
    media.addEventListener('change', rememberNarrow)
    const original = window.fetch
    window.fetch = (input, init) => {
      const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      if ((wasNarrow || media.matches) && method !== 'GET' && PREFERENCE.test(address)) {
        return Promise.resolve(new Response(JSON.stringify({ doc: {}, message: 'Not saved on a narrow screen.' }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      }
      return original(input, init)
    }
    return () => {
      media.removeEventListener('change', rememberNarrow)
      window.fetch = original
    }
  }, [])

  useEffect(() => {
    if (!isFirst.current) return
    isFirst.current = false
    if (window.matchMedia(PHONE_OR_TABLET).matches && isLivePreviewing) setIsLivePreviewing(false)
  }, [isLivePreviewing, setIsLivePreviewing])

  const label = isLivePreviewing ? adminMessage(ui, 'Back to edit', '返回编辑') : adminMessage(ui, 'Preview', '预览')
  useEffect(() => {
    const toggler = document.getElementById('live-preview-toggler')
    toggler?.setAttribute('data-yyh-label', label)
    return () => toggler?.removeAttribute('data-yyh-label')
  }, [label])
  return null
}
