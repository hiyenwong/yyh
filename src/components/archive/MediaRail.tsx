'use client'

import { useRef, useState } from 'react'
import type { ArchiveImage } from '../../lib/content/types'
import { WorkImage } from './ArchiveCard'
import styles from './archive.module.css'

export function MediaRail({ images, zh, leadOnly = false, gallery = false }: { images: ArchiveImage[]; zh: boolean; leadOnly?: boolean; gallery?: boolean }) {
  const [index, select] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const current = images[index]
  if (!current) return null
  const imageLabel = zh ? '放大图片' : 'Enlarge image'
  return <div className={styles.mediaRail}>
    {!gallery && <button className={styles.enlarge} type="button" aria-label={imageLabel} onClick={() => dialog.current?.showModal()}>
      <WorkImage image={current} priority sizes="(max-width: 760px) 95vw, 53vw" />
    </button>}
    {gallery && <div className={styles.detailImages}>{images.map((image, number) => <button
      type="button" key={`${image.url}-${number}`} aria-label={`${imageLabel}: ${image.alt}`}
      onClick={() => { select(number); dialog.current?.showModal() }}>
      <WorkImage image={image} sizes="(max-width: 760px) 94vw, 47vw" />
    </button>)}</div>}
    {!leadOnly && !gallery && images.length > 1 && <div className={styles.thumbnails} aria-label={zh ? '图片' : 'Gallery'}>
      {images.map((image, number) => <button key={`${image.url}-${number}`} type="button"
        onClick={() => select(number)} aria-pressed={number === index}>
        <WorkImage image={image} sizes="82px" />
      </button>)}
    </div>}
    <dialog className={styles.mediaDialog} ref={dialog} aria-label={imageLabel}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') select((value) => Math.max(0, value - 1))
        if (event.key === 'ArrowRight') select((value) => Math.min(images.length - 1, value + 1))
      }}>
      <button type="button" onClick={() => dialog.current?.close()}>{zh ? '关闭' : 'Close'}</button>
      <WorkImage image={current} sizes="92vw" />
    </dialog>
  </div>
}
