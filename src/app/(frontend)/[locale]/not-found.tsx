import type { Metadata } from 'next'
import Link from 'next/link'
import { notFoundMetadata } from '../../../lib/content/metadata'

// The title must come from here: this is the only metadata Next.js writes into the first HTML response of a 404.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return notFoundMetadata((await params).locale === 'zh' ? 'zh' : 'en')
}

export default function NotFound() {
  return (
    <section>
      <h1>Page not found / 页面未找到</h1>
      <p><Link href="/en">Home</Link> · <Link href="/zh">首页</Link></p>
    </section>
  )
}
