import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { isPrototypeImage } from '../../../../../lib/content/prototype'

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  if (process.env.APP_ENV !== 'test' || process.env.CONTENT_SOURCE !== 'fixture' || !isPrototypeImage(name)) {
    return new Response(null, { status: 404 })
  }
  const data = await readFile(join(process.cwd(), 'tests/fixtures/prototype', `${name}.webp`))
  const requested = new URL(request.url).searchParams.get('w')
  const width = Number(requested)
  if (requested !== null && (!Number.isInteger(width) || width < 16 || width > 3840)) {
    return new Response(null, { status: 400 })
  }
  const resized = requested === null
    ? data
    : await sharp(data).resize({ width, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer()
  return new Response(new Uint8Array(resized), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' },
  })
}
