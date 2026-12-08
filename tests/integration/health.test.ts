import { expect, it } from 'vitest'
import { GET } from '../../src/app/(payload)/api/health/route'

it('returns a minimal JSON health response', async () => {
  const response = GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(await response.json()).toEqual({ status: 'ok' })
})
