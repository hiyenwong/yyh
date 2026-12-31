import Link from 'next/link'
import type { ServerProps } from 'payload'
import { adminMessage } from '../../i18n/admin'

// Admin-only left sidebar shortcut for Email Settings (Boards 10-13).
export function EmailSettingsNavLink({ i18n, user }: Pick<ServerProps, 'i18n' | 'user'>) {
  if (user?.role !== 'admin') return null

  return (
    <div className="nav-group">
      <div className="nav-group__content">
        <Link className="nav__link" href="/admin/email-settings">
          <span className="nav__link-label">
            {adminMessage(i18n.language, 'Email settings', '邮件设置')}
          </span>
        </Link>
      </div>
    </div>
  )
}
