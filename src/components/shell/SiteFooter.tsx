import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY, SITE_COPYRIGHT_PREFIX, beianBadgeSrc } from '../../lib/site-footer'
import styles from './site-footer.module.css'

export function SiteFooter({ basePath }: { basePath?: string }) {
  const badgeSrc = beianBadgeSrc(basePath)
  return (
    <footer className={`site-footer ${styles.footer}`} data-site-footer>
      <div className={`site-footer-inner ${styles.inner}`}>
        <span className={`site-footer-copyright ${styles.copyright}`} data-footer-item="copyright">
          <span>
            {SITE_COPYRIGHT_PREFIX}
            <span lang="zh-Hans">{SITE_COPYRIGHT_ENTITY}</span>
          </span>
        </span>
        <a
          className={`site-footer-link ${styles.link}`}
          data-footer-item="icp"
          href={ICP_RECORD.href}
          target="_blank"
          rel="noopener noreferrer"
          lang="zh-Hans"
        >
          {ICP_RECORD.text}
        </a>
        <a
          className={`site-footer-link site-footer-gongan ${styles.link} ${styles.gongan}`}
          data-footer-item="gongan"
          href={GONGAN_RECORD.href}
          target="_blank"
          rel="noopener noreferrer"
          lang="zh-Hans"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- small static local filing emblem, also shared with standalone error documents */}
          <img className={`site-footer-badge ${styles.badge}`} src={badgeSrc} alt="" width={28} height={30} decoding="async" />
          <span>{GONGAN_RECORD.text}</span>
        </a>
      </div>
    </footer>
  )
}
