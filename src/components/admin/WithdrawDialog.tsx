'use client'

import { useTranslation } from '@payloadcms/ui'
import { useEffect, useId, useRef } from 'react'
import { adminMessage } from '../../i18n/admin'
import styles from './withdrawn-quotes.module.css'

type Props = {
  // Set for a withdrawal from the list, which can take several quotes at once.
  names?: string[]
  onCancel: () => void
  onConfirm: () => void
}

// HIY-128 (DC-014): warns, never blocks. A native modal dialog keeps the rest of the page out of reach
// of the keyboard. Whoever opens it puts the focus back when it closes.
export function WithdrawDialog({ names, onCancel, onConfirm }: Props) {
  const { i18n: { language: ui } } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const title = useId()
  const body = useId()

  const dismiss = useRef(onCancel)
  useEffect(() => { dismiss.current = onCancel }, [onCancel])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    // The safe answer is the one Enter gives.
    cancel.current?.focus()
    // A Payload drawer takes Escape on the document before the dialog gets it, and drops its own
    // focus trap. The window hears the key first, and no one else is to act on it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss.current()
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      element.close()
    }
  }, [])

  return <dialog ref={dialog} className={styles.dialog} role="alertdialog" aria-labelledby={title} aria-describedby={body}
    onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <h2 id={title} className={styles.title}>
      <span aria-hidden="true">⚠</span>
      {names ? adminMessage(ui, 'Unpublish these quotes?', '撤回这些金句？') : adminMessage(ui, 'Unpublish this quote?', '撤回这条金句？')}
    </h2>
    <div id={body}>
      {names ? <>
        <p>{adminMessage(ui, 'These quotes are referenced by the About Page settings (quotes section):', '以下金句正被「简介设置」引用（简介页语录区块）：')}</p>
        <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>
        <p>{adminMessage(ui,
          'After unpublishing, saving the About Page will fail until the references are removed or the quotes are republished. No data is lost.',
          '撤回后，简介页的任何保存都会报错，直至你移除这些引用，或重新发布这些金句。数据不会丢失。')}</p>
      </> : <p>{adminMessage(ui,
        'This quote is referenced by the About Page settings (quotes section). After unpublishing, saving the About Page will fail until the reference is removed or the quote is republished. No data is lost.',
        '该金句正被「简介设置」引用（简介页语录区块）。撤回后，简介页的任何保存都会报错，直至你移除该引用，或重新发布这条金句。数据不会丢失。')}</p>}
      <p className={styles.hint}>{adminMessage(ui,
        'Warn-only, never blocking: the unpublish still goes through and can be undone by republishing.',
        '只提示、不阻止：撤回操作仍可完成，后果可随时通过重新发布撤销。')}</p>
    </div>
    <div className={styles.actions}>
      <button ref={cancel} type="button" onClick={onCancel}>{adminMessage(ui, 'Cancel', '取消')}</button>
      <button type="button" className={styles.confirm} onClick={onConfirm}>{adminMessage(ui, 'Unpublish anyway', '仍要撤回')}</button>
    </div>
  </dialog>
}
