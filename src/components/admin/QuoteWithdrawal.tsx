'use client'

import { PopupList, toast, useConfig, useDocumentEvents, useDocumentInfo, useForm, useModal, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { quoteName, referencedIds } from '../../lib/content/withdrawn-quotes'
import { aboutQuoteIds, isPublic, listedQuoteIds, liveQuotes } from './quote-requests'
import { WithdrawDialog } from './WithdrawDialog'
import styles from './withdrawn-quotes.module.css'

const withdrawEvent = 'yyh:withdraw-quote'

const checkFailed = (ui: string) => adminMessage(ui,
  'Could not check whether the About Page uses this quote, so nothing was unpublished. Try again.',
  '无法确认简介页是否引用了这条金句，本次没有撤回。请重试。')

function useApi(): string {
  const { config: { routes: { api }, serverURL } } = useConfig()
  return formatAdminURL({ apiRoute: api, path: '', serverURL })
}

// The menu item in place of Payload's own. The menu closes at once, so the question is asked by
// QuoteReference, which stays on the page.
export function UnpublishQuote() {
  const { id, hasPublishPermission, hasPublishedDoc, isTrashed } = useDocumentInfo()
  const { t } = useTranslation()
  if (!id || !hasPublishPermission || !hasPublishedDoc || isTrashed) return null
  return <PopupList.Button id="action-unpublish" onClick={() => {
    window.dispatchEvent(new CustomEvent(withdrawEvent, { detail: { id } }))
  }}>{t('version:unpublish')}</PopupList.Button>
}

// Says that the about page uses this quote, and asks before such a quote is withdrawn (HIY-128).
export function QuoteReference() {
  const {
    id, data, hasPublishedDoc,
    setHasPublishedDoc, setMostRecentVersionIsAutosaved, setUnpublishedVersionCount,
  } = useDocumentInfo()
  const { reset } = useForm()
  const { mostRecentUpdate } = useDocumentEvents()
  const { i18n, t } = useTranslation()
  const ui = i18n.language
  const api = useApi()
  const root = useRef<HTMLDivElement>(null)
  const busy = useRef(false)
  const returnFocus = useRef(false)
  const [referenced, setReferenced] = useState(false)
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (!id) return
    const request = new AbortController()
    aboutQuoteIds(api, request.signal)
      .then((ids) => setReferenced(ids.includes(Number(id))))
      .catch((error: unknown) => { if (!request.signal.aborted) console.error(error) })
    return () => request.abort()
  }, [api, id, mostRecentUpdate])

  // The same request and the same state changes as Payload's own button (3.94.2, elements/UnpublishButton).
  const unpublish = useCallback(async () => {
    const query = new URLSearchParams({ depth: '0', 'fallback-locale': 'null', unpublishAllLocales: 'true' })
    try {
      const response = await fetch(`${api}/quotes/${id}?${query}`, {
        method: 'PATCH', credentials: 'include', body: JSON.stringify({ _status: 'draft' }),
        headers: { 'Accept-Language': ui, 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        const answer = await response.json().catch(() => undefined) as { errors?: { message?: string }[] } | undefined
        toast.error(answer?.errors?.[0]?.message ?? t('error:unPublishingDocument'))
        return
      }
      void reset({ ...(data ?? {}), _status: 'draft' })
      toast.success(t('version:unpublishedSuccessfully'))
      setUnpublishedVersionCount(1)
      setMostRecentVersionIsAutosaved(false)
      setHasPublishedDoc(false)
    } catch (error) {
      console.error(error)
      toast.error(t('error:unPublishingDocument'))
    }
  }, [api, data, id, reset, setHasPublishedDoc, setMostRecentVersionIsAutosaved, setUnpublishedVersionCount, t, ui])

  // Back to the menu that was used: its item is gone by now.
  const focusMenu = useCallback(() => {
    root.current?.closest('form')?.querySelector<HTMLElement>('.doc-controls__popup button')?.focus()
  }, [])

  useEffect(() => {
    if (asking || !returnFocus.current) return
    returnFocus.current = false
    focusMenu()
  }, [asking, focusMenu])

  useEffect(() => {
    const ask = async (event: Event) => {
      if (String((event as CustomEvent<{ id: unknown }>).detail.id) !== String(id) || busy.current) return
      busy.current = true
      try {
        // Asked again at the moment of withdrawing: the about page may have changed since this page opened.
        const isUsed = (await aboutQuoteIds(api)).includes(Number(id))
        setReferenced(isUsed)
        if (isUsed) setAsking(true)
        else {
          await unpublish()
          focusMenu()
        }
      } catch (error) {
        console.error(error)
        toast.error(checkFailed(ui))
        focusMenu()
      } finally {
        busy.current = false
      }
    }
    window.addEventListener(withdrawEvent, ask)
    return () => window.removeEventListener(withdrawEvent, ask)
  }, [api, focusMenu, id, ui, unpublish])

  const close = () => { returnFocus.current = true; setAsking(false) }

  return <div ref={root}>
    {referenced && hasPublishedDoc && <div className={styles.reference}>
      <p className={styles.badges}>
        <span className={styles.badge}>{adminMessage(ui, 'Published', '已发布')}</span>
        <span className={`${styles.badge} ${styles.used}`}>{adminMessage(ui, 'Referenced by About Page', '被简介页引用')}</span>
      </p>
      <p className={styles.hint}>{adminMessage(ui,
        'This quote is currently referenced by About Page settings and shown on the public About page.',
        '此金句当前被「简介设置 → 语录」引用，发布在简介页。')}</p>
    </div>}
    {asking && <WithdrawDialog onCancel={close} onConfirm={() => { close(); void unpublish() }} />}
  </div>
}

// The list can withdraw several quotes at once, through Payload's own button and confirmation. Their
// request is held here until the question about the about page is answered.
export function QuoteListWithdrawal() {
  const api = useApi()
  const { i18n: { language: ui } } = useTranslation()
  const { closeModal } = useModal()
  const [question, setQuestion] = useState<{ names: string[]; answer: (go: boolean) => void }>()

  useEffect(() => {
    const original = window.fetch

    // The referenced, public quotes that this request would withdraw.
    const affected = async (search: URLSearchParams): Promise<string[]> => {
      const used = (await liveQuotes(api, await aboutQuoteIds(api))).filter(isPublic)
      if (!used.length) return []
      const listed = await listedQuoteIds(api, search)
      const ids = referencedIds(listed, used.map(({ id }) => id))
      return ids.map((id) => quoteName(ui, id, used.find((quote) => quote.id === id)?.text as never))
    }

    // Answered so that Payload's list says and changes nothing.
    const cancelled = () => new Response(JSON.stringify({ docs: [], errors: [] }), { status: 400, headers: { 'Content-Type': 'application/json' } })

    const held: typeof window.fetch = async (input, init) => {
      const address = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin)
      const isWithdrawal = init?.method?.toUpperCase() === 'PATCH' && address.pathname === new URL(`${api}/quotes`, window.location.origin).pathname
        && init.body === JSON.stringify({ _status: 'draft' })
      if (!isWithdrawal) return original(input, init)
      let names: string[]
      try {
        names = await affected(address.searchParams)
      } catch (error) {
        console.error(error)
        toast.error(checkFailed(ui))
        return cancelled()
      }
      if (!names.length) return original(input, init)
      // Payload's confirmation holds the keyboard until it is gone.
      closeModal('unpublish-quotes')
      await new Promise((done) => setTimeout(done, 300))
      const opener = document.activeElement as HTMLElement | null
      const go = await new Promise<boolean>((answer) => setQuestion({ names, answer }))
      setQuestion(undefined)
      setTimeout(() => opener?.focus(), 0)
      return go ? original(input, init) : cancelled()
    }

    window.fetch = held
    return () => { window.fetch = original }
  }, [api, closeModal, ui])

  return question ? <WithdrawDialog names={question.names} onCancel={() => question.answer(false)} onConfirm={() => question.answer(true)} /> : null
}
