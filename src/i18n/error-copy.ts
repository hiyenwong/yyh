import type { Locale } from './locale'

export const siteName = { en: 'Yu Youhan Archive', zh: '余友涵档案' } as const satisfies Record<Locale, string>

/** Copy for the 500 page; the English and Chinese versions say the same thing. */
export const errorCopy = {
  en: {
    title: 'Something went wrong',
    body: 'The archive could not load this page. It may be restarting for an update. Please try again in a moment.',
    retry: 'Try again',
    home: 'Back to home',
    reference: 'Reference',
  },
  zh: {
    title: '出了点问题',
    body: '档案暂时无法加载此页面，可能正在更新重启。请稍后再试。',
    retry: '重试',
    home: '返回首页',
    reference: '参考编号',
  },
} as const satisfies Record<Locale, Record<string, string>>

/** Copy for the 429 page shown when a visitor searches too often; same buttons as the 500 page. */
export const rateLimitCopy = {
  en: { title: 'Too many searches', body: 'Please wait about a minute, then try again.', retry: errorCopy.en.retry, home: errorCopy.en.home },
  zh: { title: '搜索过于频繁', body: '请等约一分钟后再试。', retry: errorCopy.zh.retry, home: errorCopy.zh.home },
} as const satisfies Record<Locale, Record<string, string>>
