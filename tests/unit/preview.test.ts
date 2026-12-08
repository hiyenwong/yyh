import { expect, it } from 'vitest'
import { previewScope, signPreview, verifyPreview } from '../../src/lib/content/preview'

it('binds preview links to their language, item, user and expiry', () => {
  const secret = 'test-secret'
  const now = 1_792_000_000_000
  const scope = previewScope('en', 'artworks', 10, 3)
  const token = signPreview(secret, scope, now)
  expect(verifyPreview(secret, scope, token, now)).toBe(true)
  expect(verifyPreview(secret, previewScope('zh', 'artworks', 10, 3), token, now)).toBe(false)
  expect(verifyPreview(secret, previewScope('en', 'artworks', 10, 4), token, now)).toBe(false)
  expect(verifyPreview(secret, scope, token, now + 300_000)).toBe(false)
  expect(verifyPreview(secret, scope, 'invalid', now)).toBe(false)
})
