'use client'

import { useForm } from '@payloadcms/ui'
import { useCallback } from 'react'

// Payload clears modified before handling an HTTP error. Preserve values and
// language baselines, restoring only the dirty flag for a refused submission.
export function useRetrySubmit() {
  const { submit, setModified } = useForm()
  return useCallback(async (...args: Parameters<typeof submit>) => {
    try {
      const result = await submit(...args)
      if (result?.res.ok) return result
      setModified(true)
      return undefined
    } catch (error) {
      setModified(true)
      throw error
    }
  }, [submit, setModified])
}
