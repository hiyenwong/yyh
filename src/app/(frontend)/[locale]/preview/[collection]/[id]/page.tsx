import { cache } from 'react'
import { notFoundMetadata } from '../../../../../../lib/content/metadata'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { WorkImage } from '../../../../../../components/archive/ArchiveCard'
import styles from '../../../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../../../i18n/locale'
import { isPreviewCollection, previewScope, verifyPreview } from '../../../../../../lib/content/preview'
import { getPayloadClient } from '../../../../../../lib/payload/server'
import { canManage } from '../../../../../../access/collections'

export const dynamic = 'force-dynamic'

const loadPreview = cache(async (rawLocale: string, collection: string, rawId: string, token: string | string[] | undefined) => {
  const locale = assertLocale(rawLocale)
  const id = Number(rawId)
  const secret = process.env.PREVIEW_SECRET
  if (!secret || typeof token !== 'string' || !isPreviewCollection(collection) || !/^\d+$/.test(rawId) || !Number.isSafeInteger(id)) {
    return null
  }
  const cms = await getPayloadClient()
  const { user } = await cms.auth({ headers: await headers() })
  if (!user || !verifyPreview(secret, previewScope(locale, collection, id, user.id), token) || !canManage(user, collection)) return null
  const doc = await cms.findByID({ collection, id, locale, fallbackLocale: false, depth: 1, draft: true, overrideAccess: false, user, disableErrors: true })
  if (!doc) return null
  return { locale, collection, cms, doc }
})

export async function generateMetadata({ params, searchParams }: { params: Promise<{ locale: string; collection: string; id: string }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const preview = await loadPreview((await params).locale, (await params).collection, (await params).id, (await searchParams).token)
  return preview
    ? { title: 'Draft preview', robots: { index: false, follow: false } }
    : notFoundMetadata(assertLocale((await params).locale))
}

export default async function DraftPreview({ params, searchParams }: { params: Promise<{ locale: string; collection: string; id: string }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const preview = await loadPreview((await params).locale, (await params).collection, (await params).id, (await searchParams).token)
  if (!preview) notFound()
  const { locale, collection, cms, doc } = preview
  const byline = <p className={styles.byline}>{locale === 'zh' ? '草稿预览' : 'Draft preview'}</p>
  // 生平事件在网站上只显示年份和正文（HIY-65）：预览只给正文，退役的标题、摘要与图片都不带出。
  if (collection === 'biographyEvents') {
    return <article className={`${styles.contentSection} ${styles.reading}`}>
      {byline}
      {'body' in doc && doc.body && <RichText data={doc.body} />}
    </article>
  }
  const media = 'images' in doc ? doc.images?.[0]
    : 'poster' in doc ? doc.poster : 'cover' in doc ? doc.cover : 'image' in doc ? doc.image : null
  return <article className={`${styles.contentSection} ${styles.reading}`}>
    {byline}
    <h1>{doc.title}</h1>
    {typeof media === 'object' && media?.url && media.width && media.height && <div className={styles.viewerImage}>
      <WorkImage image={{ url: new URL(media.url, cms.config.serverURL).pathname, alt: media.alt ?? '', width: media.width, height: media.height }} />
    </div>}
    {/* 文章、作品与出版物的摘要已并入正文（A16 / A08 / A18），有正文时再单独渲染摘要会重复；
        展览的摘要已并入展览前言并退役，与已发布页面一致不再渲染（HIY-129）；
        出版物的摘要在无正文时仍作兜底导语，生平事件的摘要仍是独立导语。 */}
    {doc.summary && (collection === 'biographyEvents' || (collection === 'publications' && !doc.body)) && <p>{doc.summary}</p>}
    {doc.body && <RichText data={doc.body} />}
  </article>
}
