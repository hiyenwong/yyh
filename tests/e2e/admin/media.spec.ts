import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { createMfaApiContext } from './mfa-helpers'

test('an editor uploads a work and the CMS generates an image size', async ({ playwright, baseURL }) => {
  const request = await createMfaApiContext(playwright, baseURL ?? '', 'editor')
  try {
    const buffer = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#68665c' } })
      .png().toBuffer()
    const response = await request.post('/api/media', {
      headers: { Origin: baseURL ?? '' },
      multipart: {
        file: { name: 'gallery-art.png', mimeType: 'image/png', buffer },
        _payload: JSON.stringify({ alt: 'Gallery artwork', credit: 'Studio', copyright: 'Artist estate' }),
      },
    })
    expect(response.status(), await response.text()).toBe(201)
    const { doc } = await response.json()
    expect(doc.sizes.thumbnail.width).toBe(480)
    expect((await request.get(doc.sizes.thumbnail.url)).ok()).toBeTruthy()
  } finally {
    await request.dispose()
  }
})
