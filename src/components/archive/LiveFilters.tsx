'use client'

import type { ReactNode, FormEvent } from 'react'
import { useRouter } from 'next/navigation'

export function LiveFilters({ children, action, nativeAction, className }: { children: ReactNode; action: string; nativeAction: string; className: string }) {
  const router = useRouter()
  function update(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    if (!form.reportValidity()) return
    const query = new URLSearchParams()
    new FormData(form).forEach((value, key) => {
      if (typeof value === 'string' && value) query.append(key, value)
    })
    router.replace(`${action}?${query}`, { scroll: false })
  }
  return <form id="works-filter" action={nativeAction} className={className} onChange={update}
    onSubmit={(event) => { event.preventDefault(); update(event) }}>{children}</form>
}

export function LiveSort({ children, className }: { children: ReactNode; className: string }) {
  return <div className={className} onChange={(event) => {
    if (event.target instanceof HTMLSelectElement) event.target.form?.requestSubmit()
  }}>{children}</div>
}
