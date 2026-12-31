import Link from 'next/link'
import type { ServerProps } from 'payload'
import { adminMessage } from '../../i18n/admin'
import styles from './email/email-settings.module.css'

// Dashboard shortcut to the admin-only email settings page (Board 10).
// Rendered server-side only for admins; editors receive null with zero DOM or API calls.
export function EmailSettingsLink({ i18n, user }: Pick<ServerProps, 'i18n' | 'user'>) {
  if (user?.role !== 'admin') return null
  const lang = i18n.language

  return (
    <section className={styles.dashboardSection} aria-labelledby="email-settings-dashboard-heading">
      <h2 id="email-settings-dashboard-heading" className={styles.dashboardSectionTitle}>
        {adminMessage(lang, 'System', '系统管理')}
      </h2>
      <div className={styles.dashboardCard}>
        <div className={styles.dashboardCardText}>
          <h3 className={styles.dashboardCardTitle}>
            {adminMessage(lang, 'Email settings (SMTP relay)', '邮件设置（SMTP 中继）')}
          </h3>
          <p className={styles.dashboardCardDesc}>
            {adminMessage(
              lang,
              'Configure Resend or custom SMTP for future notification emails only. Never used for password recovery.',
              '配置 Resend 或自定义 SMTP，仅用于未来通知类邮件，绝不用于找回密码。',
            )}
          </p>
        </div>
        <Link className={styles.dashboardCardBtn} href="/admin/email-settings">
          {adminMessage(lang, 'Manage email settings', '管理邮件设置')}
        </Link>
      </div>
    </section>
  )
}
