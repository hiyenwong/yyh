'use client'

import { Link, useConfig, useFormModified, useLivePreviewContext, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { previewInLanguage, shownPreviewLanguage } from '../../lib/content/preview-language'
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

type Quotes = { zh: string | null; en: string | null }

// With `locale=all` a populated quote holds each language's text. An unreadable one stays a bare ID.
type SelectedQuote = number | { _status?: string | null; text?: Partial<Record<'zh' | 'en', string | null>> | null }

// As on the public home page: the first selected, published quote with text in that language.
function leadQuote(selected: SelectedQuote[], language: 'zh' | 'en'): string | null {
  for (const quote of selected) {
    const text = typeof quote === 'object' && quote._status === 'published' ? quote.text?.[language]?.trim() : undefined
    if (text) return text
  }
  return null
}

// The quote of the About page is shown in both languages, read only.
function AboutQuote() {
  const { config: { routes, serverURL } } = useConfig()
  const { i18n } = useTranslation()
  const [quotes, setQuotes] = useState<Quotes>()

  useEffect(() => {
    const request = new AbortController()
    const path = '/globals/aboutPage?depth=1&locale=all&fallback-locale=null' as const
    fetch(formatAdminURL({ apiRoute: routes.api, path, serverURL }), { credentials: 'include', signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`About page returned ${response.status}`)
        const about: { quotes?: SelectedQuote[] | null } = await response.json()
        const selected = about.quotes ?? []
        setQuotes({ zh: leadQuote(selected, 'zh'), en: leadQuote(selected, 'en') })
      })
      .catch((error: unknown) => { if (!request.signal.aborted) { console.error(error); setQuotes({ zh: null, en: null }) } })
    return () => request.abort()
  }, [routes.api, serverURL])

  const ui = i18n.language
  return <div className={styles.quote}>
    <p className={styles.heading}>
      {adminMessage(ui, 'Quote (from the About page)', '语录（来自简介页）')} <span className={styles.readonly}>{adminMessage(ui, 'read only', '只读')}</span>
    </p>
    {quotes && <div className={styles.quotes}>
      {(['zh', 'en'] as const).map((language) => <blockquote key={language} lang={language}>
        {quotes[language] || adminMessage(ui, 'Not filled in for this language.', '这种语言还没有填写。')}
      </blockquote>)}
    </div>}
    <p className={styles.note}>
      {adminMessage(ui, 'It appears in several places on the home page. ', '它会出现在首页的多个位置。')}
      <Link href={formatAdminURL({ adminRoute: routes.admin, path: '/globals/aboutPage' })}>
        {adminMessage(ui, 'Edit it on the About page', '到简介设置中修改')}
      </Link>
    </p>
  </div>
}

const previewChoice = 'yyh:home-preview-language'
const toolbarHost = 'yyh-preview-language'

// Puts a place for the language buttons in the preview toolbar, beside the device choice.
function useToolbarHost(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const find = () => {
      const controls = document.querySelector('.live-preview-toolbar-controls')
      if (!controls) { setHost(null); return }
      let element = document.getElementById(toolbarHost)
      if (!element) {
        element = document.createElement('div')
        element.id = toolbarHost
        element.className = styles.previewLanguage
        controls.insertBefore(element, controls.children[1] ?? null)
      }
      setHost(element)
    }
    find()
    const observer = new MutationObserver(find)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return host
}

// Chinese first, then the language last chosen. Saving renews the address, so the choice is applied again.
function PreviewLanguage() {
  const { setURL, url } = useLivePreviewContext()
  const { i18n } = useTranslation()
  const isModified = useFormModified()
  const host = useToolbarHost()
  const ui = i18n.language
  const shown = shownPreviewLanguage(url ?? undefined)
  const [wanted, setWanted] = useState<'zh' | 'en'>(() => typeof window !== 'undefined' && window.localStorage.getItem(previewChoice) === 'en' ? 'en' : 'zh')
  useEffect(() => {
    if (url && shown && shown !== wanted) setURL(previewInLanguage(url, wanted))
  }, [setURL, shown, url, wanted])

  const choose = (language: 'zh' | 'en') => {
    window.localStorage.setItem(previewChoice, language)
    setWanted(language)
  }
  if (!host) return null
  return createPortal(<div role="group" aria-label={adminMessage(ui, 'Preview language', '预览语言')}>
    {(['zh', 'en'] as const).map((language) => <button
      key={language} type="button" lang={language} aria-pressed={wanted === language} onClick={() => choose(language)}
    >{language === 'zh' ? '中文' : 'English'}</button>)}
    {isModified && <span role="status">{adminMessage(ui, 'Unsaved changes. Save to update the preview.', '有未保存的改动，保存后更新预览')}</span>}
  </div>, host)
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

  return section === 'hero' ? <><PreviewLanguage /><AboutQuote /></> : null
}
