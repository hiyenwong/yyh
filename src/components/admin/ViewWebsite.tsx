'use client'

import { Button, useTranslation } from '@payloadcms/ui'

export function ViewWebsite() {
  const { i18n } = useTranslation()
  const isZh = i18n.language === 'zh'
  return (
    <Button
      el="link"
      url={isZh ? '/zh' : '/en'}
      buttonStyle="secondary"
      size="small"
      margin={false}
      className="app-header__view-website"
    >
      {isZh ? '查看官网' : 'View Website'}
    </Button>
  )
}
