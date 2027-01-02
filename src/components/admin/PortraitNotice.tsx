'use client'

import { useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './portrait-notice.module.css'

// HIY-66 A25: tells editors why the home page no longer asks for a portrait. The wording is the director's (DC-015).
const points = [
  {
    en: '“Featured Portrait” used to be chosen manually on this page; it has been removed. The old setting stays in the database for a while and is cleaned up in a later release.',
    zh: '“精选肖像”以前在本页手动选择，现已取消；旧设置内容会在库中保留一段时间，随后台版本升级清理。',
  },
  {
    en: 'Selection: published + genre "figure", the 5th by the site\'s own ordering — nothing to set manually; with fewer than 5, the homepage shows a neutral placeholder image.',
    zh: '选取规则：已发布＋题材为"人物"的第 5 件（顺序以站内作品排列为准，无需手动设置）；不足 5 件时首页显示中性占位图。',
  },
  {
    en: 'To replace: open the placeholder artwork, swap the image, fill in the details, and save.',
    zh: '替换方法：打开那件占位作品，换图、填资料、保存并公开。',
  },
]

export function PortraitNotice() {
  const { i18n: { language } } = useTranslation()
  return <div className={`${styles.notice} yyh-portrait-notice`} role="note">
    <p className={styles.title}>{adminMessage(language, 'The “Featured Portrait” section was removed', '“精选肖像”栏已移除')}</p>
    <p>{adminMessage(language,
      'The homepage portrait now comes automatically from the 5th published artwork in the “figure” genre (by display order). That slot currently holds a placeholder artwork marked “Details pending.” Once the studio provides the real information, just replace the image and fill in the details on that artwork — the homepage updates itself, with no change needed on this page.',
      '首页肖像现在自动展示“人物”题材的第 5 件已发布作品（按展示顺序）。目前该位置是一件占位作品，标注为“资料待补”；工作室提供真实资料后，直接在那件作品上替换图片并填写信息即可，首页会自动更新，不需要改动本页。',
    )}</p>
    <ul>{points.map((point) => <li key={point.en}>{adminMessage(language, point.en, point.zh)}</li>)}</ul>
  </div>
}
