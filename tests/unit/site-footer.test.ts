import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { SiteFooter } from '../../src/components/shell/SiteFooter'
import {
  GONGAN_RECORD,
  ICP_RECORD,
  SITE_COPYRIGHT_TEXT,
  beianBadgeSrc,
  renderSiteFooterHtml,
} from '../../src/lib/site-footer'

afterEach(() => {
  vi.unstubAllEnvs()
})

it('uses the verified DC-005 filing numbers and official URLs without placeholder values', () => {
  expect(SITE_COPYRIGHT_TEXT).toBe('© Copyright 2026 余友涵工作室')
  expect(ICP_RECORD.text).toBe('沪ICP备2026041489号')
  expect(ICP_RECORD.href).toBe('https://beian.miit.gov.cn/')
  expect(GONGAN_RECORD.code).toBe('31011702892958')
  expect(GONGAN_RECORD.text).toBe('沪公网安备 31011702892958号')
  expect(GONGAN_RECORD.href).toBe('https://beian.mps.gov.cn/#/query/webSearch?code=31011702892958')
  expect(JSON.stringify({ ICP_RECORD, GONGAN_RECORD })).not.toContain('31010402001234')
})

it('resolves the local public security badge path for both root and BASE_PATH deployments', () => {
  vi.stubEnv('BASE_PATH', '')
  expect(beianBadgeSrc()).toBe('/beian-badge.png')
  vi.stubEnv('BASE_PATH', '/yyh')
  expect(beianBadgeSrc()).toBe('/yyh/beian-badge.png')
  expect(beianBadgeSrc('/custom')).toBe('/custom/beian-badge.png')
})

it('renders the unified footer component and standalone HTML with matching legal items', () => {
  for (const html of [
    renderToStaticMarkup(createElement(SiteFooter, { basePath: '/yyh' })),
    renderSiteFooterHtml('/yyh'),
  ]) {
    expect(html).toContain('data-site-footer')
    expect(html).toContain('© Copyright 2026 ')
    expect(html).toContain('<span lang="zh-Hans">余友涵工作室</span>')
    expect(html).toContain(`href="${ICP_RECORD.href}"`)
    expect(html).toContain(`>${ICP_RECORD.text}</a>`)
    expect(html).toContain(`href="${GONGAN_RECORD.href}"`)
    expect(html).toContain(`>${GONGAN_RECORD.text}</span>`)
    expect(html).toContain('src="/yyh/beian-badge.png"')
    expect(html).toContain('alt=""')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('31010402001234')
  }
})
