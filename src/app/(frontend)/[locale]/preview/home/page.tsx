import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { PreviewBridge } from '../../../../../components/home/PreviewBridge'
import { assertLocale } from '../../../../../i18n/locale'
import { getHomeDraft } from '../../../../../lib/content/archive'
import { verifyHomePreview } from '../../../../../lib/content/preview'
import { getPayloadClient } from '../../../../../lib/payload/server'
import { HomeView } from '../../HomeView'

export const metadata = { title: 'Draft preview', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function HomeDraftPreview({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ token?: string | string[] }>
}) {
  const locale = assertLocale((await params).locale)
  const { token } = await searchParams
  const secret = process.env.PREVIEW_SECRET
  if (!secret || typeof token !== 'string') notFound()
  const cms = await getPayloadClient()
  const { user } = await cms.auth({ headers: await headers() })
  if (!user || !verifyHomePreview(secret, locale, user.id, token)) notFound()
  return <>
    <HomeView archive={await getHomeDraft(locale, user)} locale={locale} />
    <PreviewBridge label={locale === 'zh' ? '草稿预览 · 保存草稿后更新' : 'Draft preview · updates when you save'} />
  </>
}
