'use client'

import Image, { type ImageLoaderProps } from 'next/image'
import type { ArchiveImage } from '../../lib/content/types'

function prototypeLoader({ src, width }: ImageLoaderProps): string {
  return `${src}?w=${width}`
}

export function WorkImage({ image, priority = false, sizes = '(max-width: 760px) 50vw, 25vw' }: {
  image: ArchiveImage
  priority?: boolean
  sizes?: string
}) {
  const isPrototype = image.url.startsWith('/api/prototype-image/')
  return <Image src={image.url} alt={image.alt} width={image.width} height={image.height}
    loader={isPrototype ? prototypeLoader : undefined} sizes={sizes} preload={priority} fetchPriority={priority ? 'high' : undefined} />
}
