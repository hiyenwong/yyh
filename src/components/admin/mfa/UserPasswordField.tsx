'use client'

import type { TextFieldClientProps } from 'payload'
import { FieldDescription, FieldError, FieldLabel, useField, useTranslation } from '@payloadcms/ui'

const copy = {
  en: {
    label: 'Initial / reset password (at least 12 characters)',
    placeholder: 'Leave blank to keep current password',
    description: 'With local strategy disabled, saving calls hashPassword() server-side to store hash and salt and clears plaintext. Newly created users must still enroll TOTP on first sign-in.',
  },
  zh: {
    label: '初始密码 / 重置密码（至少 12 位）',
    placeholder: '留空表示不修改当前密码',
    description: '禁用本地策略后，保存时由后台受控调用 hashPassword() 写入 hash 与 salt 并清除明文；新建用户首次登录仍须强制绑定 TOTP。',
  },
} as const

export function UserPasswordField({ field, path }: TextFieldClientProps) {
  const { value, setValue, showError, errorMessage } = useField<string>({ path })
  const { i18n } = useTranslation()
  const t = i18n.language === 'zh' ? copy.zh : copy.en
  const inputId = `field-${path.replace(/\./g, '__')}`

  return (
    <div className={`field-type text${showError ? ' error' : ''}`}>
      <FieldLabel htmlFor={inputId} label={field.label ?? t.label} />
      <div className="field-type__wrap">
        <FieldError message={errorMessage} path={path} showError={showError} />
        <input
          id={inputId}
          name={path}
          type="password"
          autoComplete="new-password"
          minLength={12}
          placeholder={t.placeholder}
          value={value ?? ''}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <FieldDescription description={t.description} path={path} />
    </div>
  )
}
