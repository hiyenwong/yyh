import type { PayloadRequest, RelationshipFieldManyValidation } from 'payload'
import { relationship } from 'payload/shared'
import { canManage } from '../access/collections'
import { selectedIds } from '../lib/content/home-selection'
import { publishedLanguages, readPath } from '../lib/content/languages'
import { quoteName, withdrawnMessage } from '../lib/content/withdrawn-quotes'
import { nestedRequest } from './publishing'

// Names each selected quote that is no longer published, in the order selected. The text of a
// withdrawn quote is private again, so only a user who manages quotes is shown it (HIY-48).
async function withdrawnNames(req: PayloadRequest, ids: number[]): Promise<string[]> {
  const { docs } = await req.payload.find({
    collection: 'quotes', where: { id: { in: ids } }, pagination: false, depth: 0, draft: false,
    locale: 'all', req: nestedRequest(req),
  })
  const records = new Map(docs.map((doc) => [doc.id, doc]))
  return [...new Set(ids)].flatMap((id) => {
    const record = records.get(id)
    if (!record || publishedLanguages(record._status).length) return []
    const texts = canManage(req.user, 'quotes')
      ? { en: readPath(record, 'text.en') as string | undefined, zh: readPath(record, 'text.zh') as string | undefined }
      : undefined
    return [quoteName(req.i18n.language, id, texts)]
  })
}

// Payload's own check refuses a withdrawn quote too, but names it only by its ID. It still judges
// everything else.
export const validateAboutQuotes: RelationshipFieldManyValidation = async (value, options) => {
  const ids = selectedIds(value)
  if (options.event !== 'onChange' && ids.length) {
    const names = await withdrawnNames(options.req, ids)
    if (names.length) return withdrawnMessage(options.req.i18n.language, names)
  }
  return relationship(value, options)
}
