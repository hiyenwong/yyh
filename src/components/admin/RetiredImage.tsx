'use client'

import { Button, useField, useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'

// A field that is no longer edited, but whose stored image still counts as a use of that image: while it is linked,
// the image cannot be deleted. An entry without an image shows nothing. One with an image offers only to remove it.
export function RetiredImage({ path }: { path: string }) {
  const { setValue, value } = useField<number | { id: number } | null>({ path })
  const { i18n } = useTranslation()
  const ui = i18n.language
  if (value === null || value === undefined) return null
  const id = typeof value === 'object' ? value.id : value
  return (
    <div className="field-type" data-retired-image>
      <p>{adminMessage(ui, `An image (ID ${id}) is still linked to this event. It is no longer shown on the website, but it cannot be deleted while it is linked.`,
        `仍有一张图片（ID ${id}）关联在这个事件上。它不再显示在网站上，但在关联期间无法删除该图片。`)}</p>
      <Button buttonStyle="secondary" size="small" onClick={() => setValue(null)}>
        {adminMessage(ui, 'Remove image', '移除图片')}
      </Button>
    </div>
  )
}
