import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPrototypeImage } from '../../../../../lib/content/prototype'

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  if (process.env.APP_ENV !== 'test' || process.env.CONTENT_SOURCE !== 'fixture' || !isPrototypeImage(name)) {
    return new Response(null, { status: 404 })
  }
  const data = await readFile(join(process.cwd(), 'tests/fixtures/prototype', `${name}.webp`))
  return new Response(new Uint8Array(data), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' },
  })
}
