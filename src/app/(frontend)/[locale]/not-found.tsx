import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Page not found | 页面未找到 | Yu Youhan Archive' }

export default function NotFound() {
  return (
    <section>
      <h1>Page not found / 页面未找到</h1>
      <p><Link href="/en">Home</Link> · <Link href="/zh">首页</Link></p>
    </section>
  )
}
