import type { ServerProps } from 'payload'
import { adminMessage } from '../../i18n/admin'
import { releaseLabel } from '../../lib/release'
import styles from './site-version.module.css'

export function SiteVersion({ i18n }: Pick<ServerProps, 'i18n'>) {
  return <p className={styles.version}>
    {adminMessage(i18n.language, 'Site version', '网站版本')}{' '}
    <span>{releaseLabel(process.env.SITE_VERSION, process.env.SITE_COMMIT)}</span>
  </p>
}
