import { cache } from 'react'
import { notFoundMetadata } from '../../../../../lib/content/metadata'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { PreviewBridge } from '../../../../../components/home/PreviewBridge'
import { assertLocale } from '../../../../../i18n/locale'
import { getHomeDraft } from '../../../../../lib/content/archive'
import { verifyHomePreview } from '../../../../../lib/content/preview'
import { getPayloadClient } from '../../../../../lib/payload/server'
import { HomeView } from '../../HomeView'
import { canManage } from '../../../../../access/collections'

export const dynamic = 'force-dynamic'

const loadPreview = cache(async (rawLocale: string, token: string | string[] | undefined) => {
  const locale = assertLocale(rawLocale)
  const secret = process.env.PREVIEW_SECRET
  if (!secret || typeof token !== 'string') return null
  const cms = await getPayloadClient()
  const { user } = await cms.auth({ headers: await headers() })
  if (!user || !verifyHomePreview(secret, locale, user.id, token) || !canManage(user, 'homePage')) return null
  return { locale, user }
})

export async function generateMetadata({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const preview = await loadPreview((await params).locale, (await searchParams).token)
  return preview
    ? { title: 'Draft preview', robots: { index: false, follow: false } }
    : notFoundMetadata(assertLocale((await params).locale))
}

export default async function HomeDraftPreview({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string | string[] }> }) {
  const preview = await loadPreview((await params).locale, (await searchParams).token)
  if (!preview) notFound()
  const { locale, user } = preview
  return <>
    <HomeView archive={await getHomeDraft(locale, user)} locale={locale} />
    <PreviewBridge label={locale === 'zh' ? '草稿预览 · 保存草稿后更新' : 'Draft preview · updates when you save'} />
  </>
}
