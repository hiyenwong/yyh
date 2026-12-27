'use client'

import { adminMessage } from '../../i18n/admin'
import { languages, type Language, type LanguageStatus } from '../../lib/content/languages'
import { languageName } from './LanguageStatus'

type Props = { ui: string; status: LanguageStatus; chosen: Record<Language, boolean> }

// Publishing a language also publishes the shared values of the draft, which the public page of the
// other language shows too. Lists the ones that would change there, as soon as that page is left out.
export function SharedChanges({ ui, status, chosen }: Props) {
  const left = languages.filter((language) => status.languages[language].isPublished && !chosen[language])
  const isShown = languages.some((language) => chosen[language]) && left.length > 0 && status.sharedChanges.length > 0
  const names = left.map((language) => languageName(ui, language)).join(adminMessage(ui, ' and ', '和'))
  // The region stays on the page, empty or not, because a screen reader announces only changes made inside one that was already there.
  return <div role="status">
    {isShown && <>
      <p>{adminMessage(ui, `These changes are shared and also appear on the ${names} page:`, `以下内容两种语言共用，${names}页面也会同时更新：`)}</p>
      <ul>{status.sharedChanges.map(({ path, label }) => <li key={path}>{adminMessage(ui, label.en, label.zh)}</li>)}</ul>
    </>}
  </div>
}
