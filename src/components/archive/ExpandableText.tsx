'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import styles from './archive.module.css'

export function ExpandableText({ children, zh }: { children: ReactNode; zh: boolean }) {
  const content = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const element = content.current
    if (!element) return
    const measure = () => { if (!expanded) setOverflow(element.scrollHeight > element.clientHeight + 1) }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [expanded])
  return <div>
    <div ref={content} className={expanded ? undefined : styles.eightLines}>{children}</div>
    {overflow && <button className={styles.moreButton} type="button" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? (zh ? '收起' : 'Collapse') : (zh ? '更多' : 'More')}</button>}
  </div>
}
