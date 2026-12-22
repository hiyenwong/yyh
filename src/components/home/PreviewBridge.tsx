'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import styles from './preview-bridge.module.css'

// scrollIntoView would also scroll the admin around the frame and push its toolbar out of view.
function showSection(name: string) {
  const section = name === 'hero' ? null : document.querySelector(`[data-home-section="${CSS.escape(name)}"]`)
  window.scrollTo(0, section ? section.getBoundingClientRect().top + window.scrollY : 0)
}

// Connects the draft page to the admin that shows it: refresh after a save, follow the open tab.
export function PreviewBridge({ label }: { label: string }) {
  const router = useRouter()

  useEffect(() => {
    const isFramed = window.parent !== window
    const admin: Window | null = window.opener ?? (isFramed ? window.parent : null)
    let section = 'hero'
    let width = window.innerWidth
    // Switching between desktop and phone moves everything; return to the open section.
    const followResize = () => {
      if (width === window.innerWidth) return
      width = window.innerWidth
      if (isFramed) showSection(section)
    }
    const receive = ({ data, origin, source }: MessageEvent<unknown>) => {
      if (origin !== window.location.origin || source !== admin || typeof data !== 'object' || data === null || !('type' in data)) return
      if (data.type === 'payload-document-event') router.refresh()
      if (data.type === 'home-section' && 'section' in data && typeof data.section === 'string') {
        section = data.section
        showSection(section)
      }
    }
    // Public pages refuse to load in a frame, so links would leave the preview blank.
    const keepInPreview = (event: MouseEvent) => {
      if (isFramed && event.target instanceof Element && event.target.closest('a')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('message', receive)
    window.addEventListener('resize', followResize)
    document.addEventListener('click', keepInPreview, true)
    admin?.postMessage({ type: 'payload-live-preview', ready: true }, window.location.origin)
    return () => {
      window.removeEventListener('message', receive)
      window.removeEventListener('resize', followResize)
      document.removeEventListener('click', keepInPreview, true)
    }
  }, [router])

  return <p className={styles.badge}>{label}</p>
}
