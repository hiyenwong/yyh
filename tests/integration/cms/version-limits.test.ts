import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'

// A save of both languages is two versions: the Chinese one and the English one. The limit doubles with it,
// so the history an editor can go back through stays as long as it was.
let cms: Payload
beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

const bilingual = ['artworks', 'exhibitions', 'publications', 'biographyEvents', 'articles', 'quotes'] as const

it.each(bilingual)('keeps 50 versions of %s', (slug) => {
  const versions = cms.collections[slug].config.versions
  expect(versions && versions.maxPerDoc).toBe(50)
})

it('keeps 50 versions of the home page', () => {
  const versions = cms.globals.config.find((global) => global.slug === 'homePage')?.versions
  expect(versions && versions.max).toBe(50)
})
