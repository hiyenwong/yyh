import { describe, expect, it } from 'vitest'
import { parseEnv } from '../../src/lib/env'

const valid = {
  APP_ENV: 'test',
  DATABASE_URL: 'file:./data/yyh.db',
  MEDIA_DIR: './data/media',
  CONTENT_SOURCE: 'fixture',
}

describe('parseEnv', () => {
  it('returns the configured environment', () => {
    expect(parseEnv(valid)).toEqual(valid)
  })

  it('rejects fixture content in production', () => {
    expect(() => parseEnv({ APP_ENV: 'production', CONTENT_SOURCE: 'fixture' }))
      .toThrow('Fixture content is forbidden in production')
  })

  it.each(['APP_ENV', 'DATABASE_URL', 'MEDIA_DIR', 'CONTENT_SOURCE'])(
    'identifies missing %s',
    (name) => {
      expect(() => parseEnv({ ...valid, [name]: undefined })).toThrow(name)
    },
  )

  it.each([
    { APP_ENV: 'preview' },
    { CONTENT_SOURCE: 'unknown' },
    { DATABASE_URL: 'https://example.test/db' },
    { MEDIA_DIR: '  ' },
  ])('rejects invalid settings %o', (overrides) => {
    expect(() => parseEnv({ ...valid, ...overrides })).toThrow()
  })
})
