import { describe, expect, it } from 'vitest'
import { nameValidatedLanguage } from '../../src/lib/payload/validation-labels'

// A production build holds two copies of Payload. An error of one is no instance of the classes of the
// other, and the copy that builds the answer then leaves its data out. Such an error is made here.
const data = { collection: 'articles', id: 1, errors: [{ path: 'body', label: 'Body — Chinese', message: 'Invalid.' }] }
const foreign = Object.assign(new Error('The following field is invalid: Body — Chinese'), { name: 'ValidationError', data, status: 400 })
const stripped = { errors: [{ message: foreign.message }] }

const answer = async (locale: string, error: Error = foreign, result: unknown = stripped) =>
  (await nameValidatedLanguage({ error, req: { locale }, result } as never) as { response?: unknown } | undefined)?.response

const full = (label: string) => ({ errors: [{
  name: 'ValidationError', message: `The following field is invalid: ${label}`,
  data: { ...data, errors: [{ ...data.errors[0], label }] },
}] })

describe('the answer to a refused save', () => {
  it.each([['en', 'Body — English'], ['zh', 'Body — Chinese']])('carries the fields, named in the language of the request (%s)', async (locale, label) => {
    expect(await answer(locale)).toEqual(full(label))
  })

  it('keeps what else the answer holds', async () => {
    expect(await answer('en', foreign, { ...stripped, stack: 'trace' })).toEqual({ ...full('Body — English'), stack: 'trace' })
  })

  it('leaves a hidden message hidden, and other errors as they are', async () => {
    expect(await answer('en', foreign, { errors: [{ message: 'Something went wrong.' }] })).toBeUndefined()
    expect(await answer('en', new Error('disk full'), { errors: [{ message: 'disk full' }] })).toBeUndefined()
    expect(data.errors[0]?.label).toBe('Body — Chinese')
  })
})
