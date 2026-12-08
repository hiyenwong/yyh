import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, vi } from 'vitest'

const parent = resolve('test-results/db')
await mkdir(parent, { recursive: true })
const workspace = await mkdtemp(join(parent, 'worker-'))
const media = join(workspace, 'media')
await mkdir(media)

vi.stubEnv('PAYLOAD_SECRET', randomBytes(32).toString('hex'))
vi.stubEnv('PREVIEW_SECRET', randomBytes(32).toString('hex'))
vi.stubEnv('APP_ENV', 'test')
vi.stubEnv('CONTENT_SOURCE', 'payload')
vi.stubEnv('DATABASE_URL', pathToFileURL(join(workspace, 'yyh.db')).href)
vi.stubEnv('MEDIA_DIR', media)

afterAll(async () => {
  vi.unstubAllEnvs()
  await rm(workspace, { recursive: true, force: true })
})
