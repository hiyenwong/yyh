'use client'

import { Link, useConfig, useLivePreviewContext, useLocale, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import styles from './home-admin.module.css'

const desktopWidth = 1440
const phone = { width: 390, height: 844 }
const zoomSteps = 16
const smallestZoom = 0.25

// The preview column is narrower than a desktop page and would otherwise show the phone layout.
function useFittedPreview() {
  const { breakpoint, setBreakpoint, setSize, setZoom, shouldRenderIframe } = useLivePreviewContext()

  useEffect(() => {
    if (breakpoint === 'responsive') {
      setBreakpoint('desktop')
      return
    }
    const column = document.querySelector('.live-preview-window__main')
    const isDesktop = breakpoint === 'desktop'
    // Leave sizes typed into the toolbar alone.
    if (!shouldRenderIframe || !column || (!isDesktop && breakpoint !== 'mobile')) return
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (!width || !height) return
      setSize({ type: 'reset', value: isDesktop ? { width, height } : { width: phone.width, height: Math.min(phone.height, height) } })
      setZoom(isDesktop ? Math.min(1, Math.max(smallestZoom, Math.floor(width / desktopWidth * zoomSteps) / zoomSteps)) : 1)
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [breakpoint, setBreakpoint, setSize, setZoom, shouldRenderIframe])
}

function AboutQuote() {
  const { config: { routes, serverURL } } = useConfig()
  const { code } = useLocale()
  const { i18n } = useTranslation()
  const [quote, setQuote] = useState<string | null>()

  useEffect(() => {
    const request = new AbortController()
    const path = `/globals/aboutPage?depth=0&locale=${code}&fallback-locale=null` as const
    fetch(formatAdminURL({ apiRoute: routes.api, path, serverURL }), { credentials: 'include', signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`About page returned ${response.status}`)
        const about: { quote?: string | null } = await response.json()
        setQuote(about.quote ?? null)
      })
      .catch((error: unknown) => { if (!request.signal.aborted) { console.error(error); setQuote(null) } })
    return () => request.abort()
  }, [code, routes.api, serverURL])

  return <div className={styles.quote}>
    <p className={styles.heading}>{adminMessage(i18n.language, 'Quote (from the About page)', '语录（来自简介页）')}</p>
    {quote !== undefined && <blockquote lang={code}>
      {quote || adminMessage(i18n.language, 'Not filled in for this language.', '这种语言还没有填写。')}
    </blockquote>}
    <p className={styles.note}>
      {adminMessage(i18n.language, 'It appears in several places on the home page. ', '它会出现在首页的多个位置。')}
      <Link href={formatAdminURL({ adminRoute: routes.admin, path: '/globals/aboutPage' })}>
        {adminMessage(i18n.language, 'Edit it on the About page', '到简介设置中修改')}
      </Link>
    </p>
  </div>
}

// Rendered once per tab, so opening a tab mounts it and moves the preview to the same section.
export function HomeSection({ section }: { section: string }) {
  const { appIsReady, iframeRef, popupRef, previewWindowType, url } = useLivePreviewContext()
  useFittedPreview()

  // Payload reloads the frame when the preview address is renewed, but not a separate window.
  useEffect(() => {
    const popup = popupRef?.current
    if (previewWindowType === 'popup' && popup && !appIsReady && url && popup.location.href !== url) popup.location.replace(url)
  }, [appIsReady, popupRef, previewWindowType, url])

  useEffect(() => {
    if (!appIsReady) return
    const preview = previewWindowType === 'popup' ? popupRef?.current : iframeRef.current?.contentWindow
    preview?.postMessage({ type: 'home-section', section }, window.location.origin)
  }, [appIsReady, iframeRef, popupRef, previewWindowType, section])

  return section === 'hero' ? <AboutQuote /> : null
}
