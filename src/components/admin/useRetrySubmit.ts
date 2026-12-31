'use client'

import { useForm } from '@payloadcms/ui'
import { useCallback } from 'react'

type SubmitOptions = Parameters<ReturnType<typeof useForm>['submit']>[0]
type SubmitResult = { res: Response } & Record<string, unknown>
type Run = (options?: SubmitOptions) => Promise<SubmitResult | undefined | void>

// Payload clears modified before handling an HTTP error. Preserve values and
// language baselines, restoring only the dirty flag for a refused submission.
// An alternate submit implementation can be passed in (RetrySaveButton passes the
// keeping-changes submit of HIY-81): the retry behaviour wraps it from the outside,
// so a refusal re-dirties the form without touching the merge semantics.
export function useRetrySubmit(run?: Run) {
  const { submit, setModified } = useForm()
  const call: Run = run ?? submit
  return useCallback(async (options?: SubmitOptions) => {
    try {
      const result = await call(options)
      if ((result as SubmitResult | undefined)?.res.ok) return result
      setModified(true)
      return undefined
    } catch (error) {
      setModified(true)
      throw error
    }
  }, [call, setModified])
}
