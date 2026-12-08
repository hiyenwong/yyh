import { ValidationError } from 'payload'
import type { File } from 'payload'
import sharp from 'sharp'

export const maxUploadBytes = 20 * 1024 * 1024
export const imageMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif']

export async function validateUpload(file: File): Promise<File> {
  try {
    if (
      !imageMimes.includes(file.mimetype) ||
      /[/\\\u0000-\u001f]/u.test(file.name) ||
      file.size > maxUploadBytes ||
      file.data.length > maxUploadBytes
    ) throw new Error('Invalid upload')

    const image = sharp(file.data, { failOn: 'warning', limitInputPixels: 64_000_000 })
    const { format, compression, pages } = await image.metadata()
    const actualMime = format === 'heif' && compression === 'av1' ? 'image/avif' : `image/${format}`
    if (actualMime !== file.mimetype || (pages ?? 1) > 1) throw new Error('Invalid image format')

    const data = await image.autoOrient().toBuffer()
    if (data.length > maxUploadBytes) throw new Error('Normalized image is too large')
    return { ...file, data, size: data.length }
  } catch {
    throw new ValidationError({
      errors: [{ path: 'file', message: 'Upload a valid JPEG, PNG, WebP or AVIF image up to 20 MiB.' }],
    })
  }
}
