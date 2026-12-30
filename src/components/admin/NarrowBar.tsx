'use client'

import { useEffect } from 'react'
import { watchAllBars } from './narrow-bar'

// Measures the sticky area of every edit page on a phone, so the jumps and the focus stop below it.
export function NarrowBar() {
  useEffect(() => watchAllBars(), [])
  return null
}
