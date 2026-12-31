import type { Metadata } from 'next'
import Link from 'next/link'
import { publicLocales } from '../../../i18n/public-locales'
import { notFoundMetadata } from '../../../lib/content/metadata'

// The title must come from here: this is the only metadata Next.js writes into the first HTML response of a 404.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return notFoundMetadata((await params).locale === 'zh' ? 'zh' : 'en')
}

// English only while the Chinese pages are not shown; the bilingual wording returns with them.
export default function NotFound() {
  if (publicLocales.includes('zh')) {
    return (
      <section data-archive-page="not-found">
        <h1>Page not found / 页面未找到</h1>
        <p><Link href="/en">Home</Link> · <Link href="/zh">首页</Link></p>
      </section>
    )
  }
  return (
    <section data-archive-page="not-found">
      <h1>Page not found</h1>
      <p><Link href="/en">Home</Link></p>
    </section>
  )
}
