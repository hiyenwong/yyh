'use client'

import { adminMessage } from '../../i18n/admin'
import { languages, type Language, type LanguageStatus } from '../../lib/content/languages'
import { languageName } from './LanguageStatus'
import { sharedChangeRows } from './shared-change-value'
import styles from './language-status.module.css'

type Props = { ui: string; status: LanguageStatus; chosen: Record<Language, boolean> }

// Publishing a language also publishes the shared values of the draft, which the public page of the
// other language shows too. Lists the ones that change, with what visitors see now and what they will see.
export function SharedChanges({ ui, status, chosen }: Props) {
  const picked = languages.filter((language) => chosen[language])
  // A page that was never public stays hidden, so it shows nothing of the change.
  const alsoUpdated = languages.filter((language) => !chosen[language] && status.languages[language].isPublished)
  const isBoth = picked.length === languages.length
  const notSet = adminMessage(ui, 'Not set', '未填写')
  const rows = sharedChangeRows(ui, status, notSet)
  const isShown = picked.length > 0 && (isBoth || alsoUpdated.length > 0) && rows.length > 0
  const names = alsoUpdated.map((language) => languageName(ui, language)).join(adminMessage(ui, ' and ', '和'))
  const intro = isBoth
    ? adminMessage(ui, 'These changes are shared and appear on both pages:', '以下内容两种语言共用，两个页面都会更新：')
    : adminMessage(ui, `These changes are shared and also appear on the ${names} page:`, `以下内容两种语言共用，${names}页面也会同时更新：`)
  // The region stays on the page, empty or not, because a screen reader announces only changes made inside one that was already there.
  return <div role="status" className={styles.shared}>
    {isShown && <>
      <p>{intro}</p>
      <ul>{rows.map((row) => <li key={row.key}>
        {row.label}
        {row.before !== null && row.after !== null && <>{adminMessage(ui, ': ', '：')}<del>{row.before}</del> → <strong>{row.after}</strong></>}
      </li>)}</ul>
    </>}
  </div>
}
