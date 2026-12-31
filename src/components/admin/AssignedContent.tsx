'use client'

import { useField, useTranslation } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { manageableKeys, type ManageableKey } from '../../access/collection-keys'
import { adminMessage } from '../../i18n/admin'
import styles from './permissions.module.css'
import { useState } from 'react'

const labels: Record<ManageableKey, [string, string]> = {
  artworks: ['Artworks', '作品'], exhibitions: ['Exhibitions', '展览'], articles: ['Articles', '文章'],
  publications: ['Publications', '出版物'], biographyEvents: ['Biography Events', '生平事件'], quotes: ['Quotes', '金句'],
  homePage: ['Home Page', '首页设置'], aboutPage: ['About Page', '简介设置'],
}
export function AssignedContent({ path, readOnly }: SelectFieldClientProps) {
  const { value, initialValue, setValue } = useField<ManageableKey[]>({ path })
  const { i18n: { language } } = useTranslation()
  const chosen = value ?? []
  const before = initialValue ?? []
  const [notice, setNotice] = useState('')
  const name = (key: ManageableKey) => adminMessage(language, ...labels[key])
  return <div className={styles.assignments}>
    <fieldset disabled={Boolean(readOnly)}>
      <legend>{adminMessage(language, 'Content this editor manages', '可管理的内容')}</legend>
      <p>{adminMessage(language, 'This account can create, edit, publish and delete checked types, and restore earlier versions.', '勾选后，这个账号可以新增、修改、发布、删除该类内容，也可以恢复旧版本。')}</p>
      {manageableKeys.map((key, index) => <div key={key}>
        {index === 6 && <><h3>{adminMessage(language, 'Pages this editor manages', '可管理的页面')}</h3><p>{adminMessage(language, 'Only admins can edit these unless you assign them.', '默认只有管理员能改，需要时再交给编辑。')}</p></>}
        <label className={styles.choice}>
          <input type="checkbox" checked={chosen.includes(key)} onChange={(event) => {
            setValue(event.target.checked ? [...chosen, key] : chosen.filter((item) => item !== key))
            setNotice(`${name(key)} · ${event.target.checked ? adminMessage(language, 'Added when you save', '新增，保存后生效') : adminMessage(language, 'Removed when you save', '将收回，保存后生效')}`)
          }} />
          <span>{name(key)}{key === 'artworks' && <small>{adminMessage(language, 'Also allows creating and editing taxonomy terms', '同时可以新增和修改分类词条')}</small>}{key === 'aboutPage' && <small>{adminMessage(language, 'No drafts. Visitors see changes as soon as they are saved', '没有草稿，保存后访客立即看到')}</small>}</span>
          {chosen.includes(key) !== before.includes(key) && <small>{chosen.includes(key) ? adminMessage(language, 'Added when you save', '新增，保存后生效') : adminMessage(language, 'Removed when you save', '将收回，保存后生效')}</small>}
        </label>
      </div>)}
    </fieldset>
    <p role="status" className={styles.visuallyHidden}>{notice}</p>
    <aside className={styles.summary}>
      <h3>{adminMessage(language, 'After saving, this account can', '保存后，这个账号可以')}</h3>
      {chosen.length ? <ul>{chosen.map((key) => <li key={key}>{name(key)}</li>)}<li>{adminMessage(language, 'Upload new images and edit image text', '上传新图，修改图片文字')}</li></ul> : <p role="status">{adminMessage(language, before.length ? 'After saving, this editor will not be able to edit anything' : 'This editor cannot edit anything yet', before.length ? '保存后，这个编辑将不能修改任何内容' : '这个编辑还不能修改任何内容')}</p>}
      <p>{adminMessage(language, 'Other content is limited to what is published. Only admins can delete images and taxonomy terms or replace image files.', '其他内容只能查看已发布的部分。删除图片和分类词条、替换图片文件，仍由管理员操作。')}</p>
    </aside>
  </div>
}
