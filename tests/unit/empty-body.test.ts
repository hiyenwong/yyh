import { describe, expect, it } from 'vitest'
import type { CollectionBeforeOperationHook, GlobalSlug, PayloadRequest } from 'payload'
import { holdWriteLock, releaseWriteLock } from '../../src/lib/payload/serialized-write'
import { refuseEmptyBody, withEmptyBodyRefusal, withEmptyGlobalBodyRefusal } from '../../src/lib/payload/empty-body'

const request = (body?: BodyInit, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
  Object.assign(new Request('http://localhost:3000/api/quotes', { method: 'POST', body, headers }), { context: {}, i18n: { language: 'en' }, t: (key: string) => key, user: { id: 1 }, ...extra }) as unknown as PayloadRequest
const stream = (...chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    controller.close()
  },
})
const streamed = (...chunks: string[]) => {
  const req = new Request('http://localhost:3000/api/quotes', { method: 'POST', body: stream(...chunks), duplex: 'half' } as RequestInit)
  return Object.assign(req, { context: {}, i18n: { language: 'en' }, t: (key: string) => key }) as unknown as PayloadRequest
}
const run = (req: PayloadRequest, { args = {}, operation = 'create', allowed = true, overrideAccess = false }: { args?: Record<string, unknown>; operation?: string; allowed?: boolean; overrideAccess?: boolean } = {}) =>
  refuseEmptyBody({ args, operation, overrideAccess, req, collection: { access: { create: () => allowed, update: () => allowed } } } as unknown as Parameters<CollectionBeforeOperationHook>[0])

describe('refuseEmptyBody', () => {
  it.each([
    ['no body', () => request()],
    ['a declared length of zero', () => request(new Uint8Array(0), { 'Content-Length': '0' })],
    ['a stream with no chunks', () => streamed()],
    ['a stream of empty chunks', () => streamed('', '')],
  ])('refuses a write with %s with 400', async (_name, make) => {
    for (const operation of ['create', 'update']) {
      await expect(run(make(), { operation })).rejects.toMatchObject({ status: 400, isPublic: true, message: expect.stringMatching(/^Empty request body/) })
    }
  })

  it('answers in the language of the admin', async () => {
    await expect(run(request(undefined, {}, { i18n: { language: 'zh' } }))).rejects.toThrow(/^空请求体/)
  })

  it('answers 403 to someone who may not write, not 400', async () => {
    await expect(run(request(), { allowed: false })).rejects.toMatchObject({ status: 403 })
    await expect(run(request(), { allowed: false, overrideAccess: true })).rejects.toMatchObject({ status: 400 })
  })

  it.each([
    ['a declared length', () => request('{"a":1}', { 'Content-Length': '7', 'Content-Type': 'text/plain' })],
    ['no declared length', () => streamed('', 'a=1')],
    ['a body already read', () => { const req = request('a=1'); void req.text!(); return req }],
    ['a call from code, not over HTTP', () => request(undefined, {}, { payloadAPI: 'local' })],
  ])('leaves a write alone with %s', async (_name, make) => {
    const args = {}
    expect(await run(make(), { args })).toBe(args)
  })

  it('leaves parsed data and other operations alone', async () => {
    const parsed = { data: {} }
    expect(await run(request(), { args: parsed })).toBe(parsed)
    const args = {}
    for (const operation of ['read', 'delete', 'login']) expect(await run(request(), { args, operation })).toBe(args)
  })
})

describe('the write lock held when a write is refused', () => {
  const options = (req: PayloadRequest, target: Record<string, unknown>) =>
    ({ args: {}, operation: 'update', overrideAccess: false, req, ...target }) as unknown as Parameters<CollectionBeforeOperationHook>[0]
  const entity = { access: { update: () => true } }
  const other = () => ({ context: {} }) as unknown as PayloadRequest
  const isFree = async (global: string) => Promise.race([
    holdWriteLock(other(), { global: global as GlobalSlug }).then((release) => { release(); return true }),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 50)),
  ])
  const aborted = () => Object.assign(new Request('http://localhost:3000/api/globals/x', {
    method: 'POST', duplex: 'half', body: new ReadableStream({ pull(controller) { controller.error(new Error('aborted')) } }),
  } as RequestInit), { context: {}, i18n: { language: 'en' }, t: (key: string) => key, user: { id: 1 } }) as unknown as PayloadRequest

  it.each([
    ['refused', () => request(), /^Empty request body/],
    ['cut off while its body is read', aborted, /aborted/],
  ])('is freed for a global whose write is %s', async (name, make, error) => {
    const req = make()
    await holdWriteLock(req, { global: name as GlobalSlug })
    await expect(refuseEmptyBody(options(req, { global: entity }))).rejects.toThrow(error)
    expect(await isFree(name)).toBe(true)
  })

  it('stays with a collection write, which frees it after its own clean-up', async () => {
    const req = request()
    await holdWriteLock(req, { global: 'kept' as GlobalSlug })
    await expect(refuseEmptyBody(options(req, { collection: entity }))).rejects.toThrow(/^Empty request body/)
    expect(await isFree('kept')).toBe(false)
    releaseWriteLock(req)
  })
})

describe('adding the refusal to a config', () => {
  const guard = () => undefined

  it('runs after the hooks already there, without changing the config given', () => {
    const config = { slug: 'x', fields: [], hooks: { beforeOperation: [guard] } }
    for (const add of [withEmptyBodyRefusal, withEmptyGlobalBodyRefusal]) {
      expect(add(config).hooks?.beforeOperation).toEqual([guard, refuseEmptyBody])
      expect(add({ slug: 'y', fields: [] }).hooks?.beforeOperation).toEqual([refuseEmptyBody])
    }
    expect(config.hooks.beforeOperation).toEqual([guard])
  })
})
