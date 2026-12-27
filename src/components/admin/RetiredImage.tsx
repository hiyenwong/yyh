'use client'

import { Button, useDocumentInfo, useField, useTranslation } from '@payloadcms/ui'
import { useEffect, useRef, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { useLanguageStatus } from './useLanguageStatus'

// A field that is no longer edited, but whose stored image still counts as a use of that image. An entry without an
// image shows nothing. One with an image offers only to remove it, and says what that does:
// - While the event is public in some language, the public record keeps the image until the event is published
//   again, and the image cannot be deleted until then.
// - Otherwise nothing but the draft uses the image: once the removal is saved, the image can be deleted.
// What the public record holds comes from the language status, which is read again after every save and publication.
export function RetiredImage({ path }: { path: string }) {
  const { setValue, value } = useField<number | { id: number } | null>({ path })
  const { i18n } = useTranslation()
  const { id: documentId } = useDocumentInfo()
  const { status, hasFailed } = useLanguageStatus()
  const [removedWhilePublic, setRemoved] = useState<boolean | undefined>()
  const notice = useRef<HTMLParagraphElement>(null)
  const ui = i18n.language

  const isPublic = Boolean(status && (status.languages.en.isPublished || status.languages.zh.isPublished))
  const keepsImage = isPublic && status?.shared.image != null
  const hasImage = value !== null && value !== undefined
  // Removed here, unless it was removed from a public event and the public record has since let go of the image
  // (published since the click): then there is nothing left to wait for.
  const wasRemoved = removedWhilePublic !== undefined && !(removedWhilePublic && status && !keepsImage)
  // The line that replaces the button takes the focus, so that it is read out. (The form takes the new value a moment
  // after the click, so the line is there only then.)
  const isReplaced = wasRemoved && !hasImage
  useEffect(() => {
    if (isReplaced) notice.current?.focus()
  }, [isReplaced])

  if (hasFailed) {
    return <p className="field-type" data-retired-image-unknown>{adminMessage(ui, 'The publication status of this event could not be loaded. Reload the page and try again.', '暂时读不到这个事件的发布状态，请刷新页面重试。')}</p>
  }
  if (documentId && !status) return null

  const line = (text: string) => (
    <p className="field-type" data-retired-image-removed role="status" tabIndex={-1} ref={notice}>{text}</p>
  )
  const publicRemoval = adminMessage(ui, 'Image removed. This takes effect when you publish the event.', '图片已移除。发布这个事件后才生效。')

  if (!hasImage) {
    if (keepsImage) return line(publicRemoval)
    if (!wasRemoved) return null
    // Saved once the latest saved draft no longer holds the image. (The form's own "modified" flag says nothing about
    // that: a rejected publication clears it without saving, and a later edit sets it again after the save.)
    return line(status?.draft.image != null
      ? adminMessage(ui, 'Image removed. This takes effect when you save the draft.', '图片已移除，保存草稿后生效。')
      : adminMessage(ui, 'Image removed and saved.', '图片已移除并保存。'))
  }

  const imageId = typeof value === 'object' ? value.id : value
  return (
    <div className="field-type" data-retired-image>
      <p>{keepsImage
        ? adminMessage(ui, `An image (ID ${imageId}) is still linked to this event. It is no longer shown on the timeline. To delete the image, remove it here, then publish this event.`,
          `仍有一张图片（ID ${imageId}）关联在这个事件上。它不再显示在时间线上。要删除这张图片，请先在这里移除，再发布这个事件。`)
        : adminMessage(ui, `An image (ID ${imageId}) is still linked in the draft of this event. It is not shown on the timeline. After you remove it and save the draft, the image can be deleted if nothing else uses it.`,
          `仍有一张图片（ID ${imageId}）关联在这个事件的草稿里。它不会显示在时间线上。移除并保存草稿后，如果别处没有用到，就可以删除这张图片。`)}</p>
      <Button buttonStyle="secondary" size="small" onClick={() => { setRemoved(keepsImage); setValue(null) }}>
        {adminMessage(ui, 'Remove image', '移除图片')}
      </Button>
    </div>
  )
}
