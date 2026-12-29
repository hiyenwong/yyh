import { pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { WorkImage } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/about', typeLabel(locale, 'Biography', '简介'))
}

export default async function About({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  const archive = await getArchive(locale)
  const zh = locale === 'zh'
  return <section className={styles.aboutGrid}>
    <div className={styles.aboutBio}>
      <h1>{archive.aboutTitle ?? (zh ? '余友涵' : 'Yu Youhan')}</h1>
      {archive.biography ? <RichText data={archive.biography} /> : archive.bioText && <p>{archive.bioText}</p>}
      {archive.studioEmail && <p><a href={`mailto:${archive.studioEmail}`}>{zh ? '联系工作室' : 'Contact the studio'}</a></p>}
    </div>
    {archive.portrait && <div className={styles.portrait}><WorkImage image={archive.portrait} priority sizes="(max-width: 760px) 92vw, 45vw" /></div>}
    {archive.aboutPhotos?.map((image) => <figure className={styles.aboutPhoto} key={image.url}>
      <figcaption>{!zh && /^(photograph|collection)$/i.test(image.alt.trim()) ? image.alt.trim().toLowerCase() : image.alt}</figcaption><WorkImage image={image} sizes="(max-width: 760px) 70vw, 35vw" />
      {(image.caption || image.credit) && <p className={styles.photoCaption}>{image.caption}{image.caption && image.credit && <br />}{image.credit}</p>}
    </figure>)}
    {(archive.quote || archive.quoteBody) && <section className={styles.aboutQuote}><h2>{zh ? '语录' : 'quotes'}</h2>{archive.quote && <blockquote>{archive.quote}</blockquote>}{archive.quoteBody && <RichText data={archive.quoteBody} />}</section>}
    {archive.collections && <section className={styles.aboutCollections}><h2>{zh ? '馆藏' : 'collection'}</h2><p className={styles.preline}>{archive.collections}</p></section>}
  </section>
}
