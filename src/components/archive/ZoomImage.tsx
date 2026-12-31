'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import type { ArchiveImage } from '../../lib/content/types'
import { WorkImage } from './WorkImage'
import styles from './archive.module.css'

const MIN_SCALE = 1
const MAX_SCALE = 3
const STEP = 0.25

interface Size {
  width: number
  height: number
}

export function ZoomImage({ image, zh }: { image: ArchiveImage; zh: boolean }) {
  const [scale, setScale] = useState(MIN_SCALE)
  const [baseSize, setBaseSize] = useState<Size | null>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const focusRef = useRef<{ fx: number; fy: number } | null>(null)

  const zoomed = scale > MIN_SCALE && baseSize !== null

  useLayoutEffect(() => {
    const vp = viewportRef.current
    const focus = focusRef.current
    if (!vp || !focus) return
    focusRef.current = null
    if (scale <= MIN_SCALE || !baseSize) {
      vp.scrollLeft = 0
      vp.scrollTop = 0
      return
    }
    const targetW = baseSize.width * scale
    const targetH = baseSize.height * scale
    vp.scrollLeft = Math.max(0, focus.fx * targetW - vp.clientWidth / 2)
    vp.scrollTop = Math.max(0, focus.fy * targetH - vp.clientHeight / 2)
  }, [scale, baseSize])

  const changeScale = (delta: number) => {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale + delta))
    if (next === scale) return
    const vp = viewportRef.current
    const img = stageRef.current?.querySelector('img')
    let base = baseSize
    if (scale === MIN_SCALE && img) {
      const rect = img.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        base = { width: rect.width, height: rect.height }
        setBaseSize(base)
      }
    }
    if (vp && base) {
      const oldW = base.width * scale
      const oldH = base.height * scale
      const fx = oldW <= vp.clientWidth + 0.5 ? 0.5 : Math.min(1, Math.max(0, (vp.scrollLeft + vp.clientWidth / 2) / oldW))
      const fy = oldH <= vp.clientHeight + 0.5 ? 0.5 : Math.min(1, Math.max(0, (vp.scrollTop + vp.clientHeight / 2) / oldH))
      focusRef.current = { fx, fy }
    } else {
      focusRef.current = { fx: 0.5, fy: 0.5 }
    }
    if (next === MIN_SCALE) setBaseSize(null)
    setScale(next)
  }

  return <div className={styles.zoomImage}>
    <div ref={viewportRef} className={styles.zoomViewport}>
      <div
        ref={stageRef}
        className={styles.zoomStage}
        data-zoomed={zoomed ? 'true' : undefined}
        style={zoomed ? { width: `${baseSize.width * scale}px`, height: `${baseSize.height * scale}px` } : undefined}
      >
        <WorkImage image={image} priority sizes="(max-width: 760px) 92vw, 60vw" />
      </div>
    </div>
    <div className={styles.zoomControls} aria-label={zh ? '图片缩放' : 'Image zoom'}>
      <button type="button" disabled={scale <= MIN_SCALE} aria-label={zh ? '缩小' : 'Zoom out'} onClick={() => changeScale(-STEP)}>−</button>
      <output aria-live="polite">{Math.round(scale * 100)}%</output>
      <button type="button" disabled={scale >= MAX_SCALE} aria-label={zh ? '放大' : 'Zoom in'} onClick={() => changeScale(STEP)}>+</button>
    </div>
  </div>
}
