import { describe, expect, it } from 'vitest'
import type { CollectionBeforeOperationHook, PayloadRequest } from 'payload'
import { defaultEmptyBody, withEmptyBodyDefault, withEmptyGlobalBodyDefault } from '../../src/lib/payload/empty-body'

const request = (body?: BodyInit, headers: Record<string, string> = {}) =>
  new Request('http://localhost:3000/api/quotes', { method: 'POST', body, headers }) as unknown as PayloadRequest
const run = (req: PayloadRequest, args: Record<string, unknown> = {}, operation = 'create') =>
  defaultEmptyBody({ args, operation, req } as unknown as Parameters<CollectionBeforeOperationHook>[0])
const stream = (...chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    controller.close()
  },
})
const streamed = (...chunks: string[]) =>
  new Request('http://localhost:3000/api/quotes', { method: 'POST', body: stream(...chunks), duplex: 'half' } as RequestInit) as unknown as PayloadRequest

describe('defaultEmptyBody', () => {
  it.each([
    ['no body', () => request()],
    ['a declared length of zero', () => request(new Uint8Array(0), { 'Content-Length': '0' })],
    ['a stream with no chunks', () => streamed()],
    ['a stream of empty chunks', () => streamed('', '')],
  ])('gives an empty object to a write with %s', async (_name, make) => {
    for (const operation of ['create', 'update']) {
      const args = { id: 1 }
      expect(await run(make(), args, operation)).toEqual({ id: 1, data: {} })
      expect(args).toEqual({ id: 1 })
    }
  })

  it.each([
    ['a declared length', () => request('{"a":1}', { 'Content-Length': '7', 'Content-Type': 'text/plain' })],
    ['no declared length', () => streamed('', 'a=1')],
    ['a body already read', () => { const req = request('a=1'); void req.text!(); return req }],
  ])('leaves a write alone that sent something with %s', async (_name, make) => {
    expect(await run(make())).toEqual({})
  })

  it('keeps data that was parsed', async () => {
    const args = { data: { text: 'Sent' } }
    expect(await run(request(), args)).toBe(args)
  })

  it('leaves other operations alone', async () => {
    const args = {}
    for (const operation of ['read', 'delete', 'login']) expect(await run(request(), args, operation)).toBe(args)
  })
})

describe('adding the default to a config', () => {
  const guard = () => undefined

  it('runs after the hooks already there, without changing the config given', () => {
    const config = { slug: 'x', fields: [], hooks: { beforeOperation: [guard] } }
    for (const add of [withEmptyBodyDefault, withEmptyGlobalBodyDefault]) {
      expect(add(config).hooks?.beforeOperation).toEqual([guard, defaultEmptyBody])
      expect(add({ slug: 'y', fields: [] }).hooks?.beforeOperation).toEqual([defaultEmptyBody])
    }
    expect(config.hooks.beforeOperation).toEqual([guard])
  })
})
