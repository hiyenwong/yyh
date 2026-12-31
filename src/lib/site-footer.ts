import { siteBasePath } from './content/metadata'

export const SITE_COPYRIGHT_PREFIX = '© Copyright 2026 '
export const SITE_COPYRIGHT_ENTITY = '余友涵工作室'
export const SITE_COPYRIGHT_TEXT = `${SITE_COPYRIGHT_PREFIX}${SITE_COPYRIGHT_ENTITY}`

export const ICP_RECORD = {
  text: '沪ICP备2026041489号',
  href: 'https://beian.miit.gov.cn/',
} as const

export const GONGAN_RECORD = {
  code: '31011702892958',
  text: '沪公网安备 31011702892958号',
  href: 'https://beian.mps.gov.cn/#/query/webSearch?code=31011702892958',
  iconPath: '/beian-badge.png',
} as const

/** Static path for the local public security filing emblem, honoring BASE_PATH. */
export function beianBadgeSrc(basePath = siteBasePath()): string {
  return `${basePath}${GONGAN_RECORD.iconPath}`
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character])

/** Standalone HTML markup for the unified site footer (used by the server-rendered 500 and 429 documents). */
export function renderSiteFooterHtml(basePath = ''): string {
  const badge = escapeHtml(beianBadgeSrc(basePath))
  return `<footer class="site-footer" data-site-footer>
<div class="site-footer-inner">
<span class="site-footer-copyright" data-footer-item="copyright"><span>${escapeHtml(SITE_COPYRIGHT_PREFIX)}<span lang="zh-Hans">${escapeHtml(SITE_COPYRIGHT_ENTITY)}</span></span></span>
<a class="site-footer-link" data-footer-item="icp" href="${escapeHtml(ICP_RECORD.href)}" target="_blank" rel="noopener noreferrer" lang="zh-Hans">${escapeHtml(ICP_RECORD.text)}</a>
<a class="site-footer-link site-footer-gongan" data-footer-item="gongan" href="${escapeHtml(GONGAN_RECORD.href)}" target="_blank" rel="noopener noreferrer" lang="zh-Hans"><img class="site-footer-badge" src="${badge}" alt="" width="28" height="30" decoding="async"><span>${escapeHtml(GONGAN_RECORD.text)}</span></a>
</div>
</footer>`
}
