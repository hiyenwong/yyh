import { importDesignEditorial } from './lib/import-design-editorial'
import { getEnv } from '../src/lib/env'
import { getPayloadClient } from '../src/lib/payload/server'
import { importLocalDesign } from './lib/import-local-design'

const env = getEnv()
const site = new URL(process.env.SITE_URL ?? 'http://localhost:3000')
if (
  env.APP_ENV !== 'development' || env.CONTENT_SOURCE !== 'payload'
  || !['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
) {
  throw new Error('The design import is limited to a local development Payload site.')
}

const cms = await getPayloadClient()
try {
  await cms.db.migrate()
  const created = await importLocalDesign(cms)
  const editorial = await importDesignEditorial(cms)
  process.stdout.write(`Added ${created} local sample records, ${editorial.events} timeline events, ${editorial.articleLocales} article bodies, ${editorial.publisherLocales} publisher translations and ${editorial.locationLocales} exhibition locations.\n`)
} finally {
  await cms.destroy()
}
