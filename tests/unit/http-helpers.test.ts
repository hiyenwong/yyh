import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PayloadRequest } from 'payload'
import { adminRoutes, EMAIL_SETTINGS_GLOBAL_SLUG, resolveBasePath, withBasePath } from '../../src/lib/http/admin-routes'
import { readJsonBody } from '../../src/lib/http/read-json-body'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('readJsonBody', () => {
  it('prefers non-empty req.data when already populated', async () => {
    const req = {
      data: { email: 'admin@example.test' },
      headers: new Headers({ 'content-type': 'application/json' }),
      json: vi.fn(async () => ({ email: 'ignored@example.test' })),
    } as unknown as PayloadRequest
    await expect(readJsonBody(req)).resolves.toEqual({ email: 'admin@example.test' })
    expect(req.json).not.toHaveBeenCalled()
  })

  it('falls back to req.json() when req.data is missing or empty', async () => {
    const reqUndefined = new Request('http://localhost/api/users/mfa/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ email: 'admin@example.test', password: 'secret' }),
    }) as unknown as PayloadRequest
    await expect(readJsonBody(reqUndefined)).resolves.toEqual({ email: 'admin@example.test', password: 'secret' })

    const reqEmptyData = Object.assign(
      new Request('http://localhost/api/globals/emailSettings/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ to: 'ops@example.test' }),
      }),
      { data: {} },
    ) as unknown as PayloadRequest
    await expect(readJsonBody(reqEmptyData)).resolves.toEqual({ to: 'ops@example.test' })
  })

  it('returns an empty object for malformed JSON, non-object JSON, or non-JSON content types', async () => {
    const malformed = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-valid-json',
    }) as unknown as PayloadRequest
    await expect(readJsonBody(malformed)).resolves.toEqual({})

    const arrayBody = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(['a', 'b']),
    }) as unknown as PayloadRequest
    await expect(readJsonBody(arrayBody)).resolves.toEqual({})

    const formBody = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{"email":"ignored@example.test"}',
    }) as unknown as PayloadRequest
    await expect(readJsonBody(formBody)).resolves.toEqual({})
  })
})

describe('adminRoutes and basePath resolution', () => {
  it('uses canonical emailSettings global slug and builds root paths cleanly', () => {
    vi.stubEnv('SITE_BASE_PATH', '')
    expect(EMAIL_SETTINGS_GLOBAL_SLUG).toBe('emailSettings')
    const routes = adminRoutes()
    expect(routes.login).toBe('/admin/login')
    expect(routes.emailSettings).toBe('/admin/email-settings')
    expect(routes.api.emailSettings).toBe('/api/globals/emailSettings')
    expect(routes.api.emailSettingsSave).toBe('/api/globals/emailSettings/save')
    expect(routes.api.emailSettingsTest).toBe('/api/globals/emailSettings/test')
    expect(routes.api.mfaLogin).toBe('/api/users/mfa/login')
  })

  it('prefixes all admin and API routes with SITE_BASE_PATH / BASE_PATH / SITE_URL pathname without double-prefixing', () => {
    expect(resolveBasePath({ SITE_BASE_PATH: '/yyh/', BASE_PATH: '/ignored' })).toBe('/yyh')
    expect(resolveBasePath({ BASE_PATH: '/archive', SITE_URL: 'https://example.test/ignored' })).toBe('/archive')
    expect(resolveBasePath({ SITE_URL: 'https://example.test/yyh/' })).toBe('/yyh')
    expect(resolveBasePath({ SITE_URL: 'https://example.test/' })).toBe('')

    vi.stubEnv('SITE_BASE_PATH', '/yyh')
    const routes = adminRoutes()
    expect(routes.admin).toBe('/yyh/admin')
    expect(routes.mfaSetup).toBe('/yyh/admin/mfa-setup')
    expect(routes.forgot).toBe('/yyh/admin/forgot')
    expect(routes.emailSettings).toBe('/yyh/admin/email-settings')
    expect(routes.api.emailSettings).toBe('/yyh/api/globals/emailSettings')
    expect(routes.api.emailSettingsSave).toBe('/yyh/api/globals/emailSettings/save')
    expect(routes.api.emailSettingsTest).toBe('/yyh/api/globals/emailSettings/test')
    expect(withBasePath('/yyh/admin/login', '/yyh')).toBe('/yyh/admin/login')
  })
})
