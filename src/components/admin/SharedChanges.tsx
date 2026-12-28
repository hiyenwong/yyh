'use client'

import { adminMessage } from '../../i18n/admin'
import { languages, type Language, type LanguageStatus } from '../../lib/content/languages'
import { languageName } from './LanguageStatus'
import { sharedValueText } from './shared-change-value'
import styles from './language-status.module.css'

type Change = LanguageStatus['sharedChanges'][number]

// The old and new value of one shared field. Nothing follows the name when the value is not plain text, such as an image or a list.
function Values({ ui, status, change, notSet }: { ui: string; status: LanguageStatus; change: Change; notSet: string }) {
  const before = sharedValueText(ui, change, status.shared[change.path], notSet)
  const after = sharedValueText(ui, change, status.draft[change.path], notSet)
  if (before === null || after === null) return null
  return <>{adminMessage(ui, ': ', '：')}<del>{before}</del> → <strong>{after}</strong></>
}

type Props = { ui: string; status: LanguageStatus; chosen: Record<Language, boolean> }

// Publishing a language also publishes the shared values of the draft, which the public page of the
// other language shows too. Lists the ones that change, with what visitors see now and what they will see.
export function SharedChanges({ ui, status, chosen }: Props) {
  const picked = languages.filter((language) => chosen[language])
  // A page that was never public stays hidden, so it shows nothing of the change.
  const alsoUpdated = languages.filter((language) => !chosen[language] && status.languages[language].isPublished)
  const isBoth = picked.length === languages.length
  const isShown = picked.length > 0 && (isBoth || alsoUpdated.length > 0) && status.sharedChanges.length > 0
  const names = alsoUpdated.map((language) => languageName(ui, language)).join(adminMessage(ui, ' and ', '和'))
  const notSet = adminMessage(ui, 'Not set', '未填写')
  const intro = isBoth
    ? adminMessage(ui, 'These changes are shared and appear on both pages:', '以下内容两种语言共用，两个页面都会更新：')
    : adminMessage(ui, `These changes are shared and also appear on the ${names} page:`, `以下内容两种语言共用，${names}页面也会同时更新：`)
  // The region stays on the page, empty or not, because a screen reader announces only changes made inside one that was already there.
  return <div role="status" className={styles.shared}>
    {isShown && <>
      <p>{intro}</p>
      <ul>{status.sharedChanges.map((change) => <li key={change.path}>
        {adminMessage(ui, change.label.en, change.label.zh)}
        <Values ui={ui} status={status} change={change} notSet={notSet} />
      </li>)}</ul>
    </>}
  </div>
}
