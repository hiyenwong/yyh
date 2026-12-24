'use client'

import { useState } from 'react'
import type { ArchiveImage } from '../../lib/content/types'
import { WorkImage } from './WorkImage'
import styles from './archive.module.css'

export function ZoomImage({ image, zh }: { image: ArchiveImage; zh: boolean }) {
  const [scale, setScale] = useState(1)
  return <div className={styles.zoomImage}>
    <div className={styles.zoomViewport}><div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
      <WorkImage image={image} priority sizes="(max-width: 760px) 92vw, 60vw" />
    </div></div>
    <div className={styles.zoomControls} aria-label={zh ? '图片缩放' : 'Image zoom'}>
      <button type="button" disabled={scale <= 1} aria-label={zh ? '缩小' : 'Zoom out'} onClick={() => setScale((value) => Math.max(1, value - .25))}>−</button>
      <output aria-live="polite">{Math.round(scale * 100)}%</output>
      <button type="button" disabled={scale >= 3} aria-label={zh ? '放大' : 'Zoom in'} onClick={() => setScale((value) => Math.min(3, value + .25))}>+</button>
    </div>
  </div>
}
