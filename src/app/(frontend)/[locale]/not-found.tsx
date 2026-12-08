import Link from 'next/link'

export default function NotFound() {
  return (
    <section>
      <h1>Page not found / 页面未找到</h1>
      <p><Link href="/en">Home</Link> · <Link href="/zh">首页</Link></p>
    </section>
  )
}
