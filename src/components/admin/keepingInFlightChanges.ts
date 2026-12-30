import type { useForm } from '@payloadcms/ui'

type Form = ReturnType<typeof useForm>

// Submits with the same answer-merge semantics as Payload's autosave: the form accepts the
// server values except for fields the user changed while the request was in flight, and the
// form stays "modified" so those changes ride the next save. Payload's own save buttons pass
// acceptValues: true instead, which makes the server's snapshot of the save moment wipe text
// typed into the rich text while the request flies (HIY-81). backgroundProcessing mirrors what
// autosave sets around its submit: without it the form's modified flag would be reset to false
// the moment the answer arrives, even though local changes survive the merge.
export async function submitKeepingInFlightChanges(
  form: Pick<Form, 'submit' | 'setBackgroundProcessing'>,
  options?: Parameters<Form['submit']>[0],
) {
  form.setBackgroundProcessing(true)
  try {
    return await form.submit({ acceptValues: { overrideLocalChanges: false }, ...options })
  } finally {
    form.setBackgroundProcessing(false)
  }
}
