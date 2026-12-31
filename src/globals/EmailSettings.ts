import type { GlobalConfig } from 'payload'
import { adminLabel, adminOption } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../lib/http/admin-routes'
import { saveEmailSettingsEndpoint, testEmailSettingsEndpoint } from '../lib/email/endpoints'

const never: () => false = () => false

// Storage for the SMTP relay used by future notification emails. All reads/writes of the
// credential go through src/lib/email: the encrypted value has no read access at all, and
// plain updates are disabled — saves flow through the custom endpoint which encrypts.
export const EmailSettings: GlobalConfig = {
  slug: EMAIL_SETTINGS_GLOBAL_SLUG,
  label: adminLabel('Email settings', '邮件设置'),
  admin: { hidden: true },
  access: {
    read: isAdmin,
    update: never,
    readVersions: never,
  },
  endpoints: [
    { method: 'post', path: '/save', handler: saveEmailSettingsEndpoint },
    { method: 'post', path: '/test', handler: testEmailSettingsEndpoint },
  ],
  fields: [
    { name: 'enabled', label: adminLabel('Enabled', '启用'), type: 'checkbox', defaultValue: false },
    {
      name: 'provider',
      label: adminLabel('Provider', '服务商'),
      type: 'select',
      defaultValue: 'resend',
      options: [adminOption('resend', 'Resend', 'Resend'), adminOption('custom', 'Custom SMTP', '自定义 SMTP')],
    },
    { name: 'host', label: adminLabel('SMTP host', 'SMTP 主机'), type: 'text' },
    { name: 'port', label: adminLabel('Port', '端口'), type: 'number' },
    {
      name: 'security',
      label: adminLabel('Security', '安全连接'),
      type: 'select',
      defaultValue: 'tls',
      options: [
        adminOption('tls', 'TLS (port 465)', 'TLS（465 端口）'),
        adminOption('starttls', 'STARTTLS (port 587)', 'STARTTLS（587 端口）'),
        adminOption('none', 'None (local/test relays only)', '无（仅本地/测试中继）'),
      ],
    },
    { name: 'username', label: adminLabel('Username', '用户名'), type: 'text' },
    {
      name: 'passwordEncrypted',
      type: 'text',
      hidden: true,
      access: { read: never, update: never, create: never },
    },
    {
      name: 'passwordConfigured',
      label: adminLabel('Password configured', '密码已配置'),
      type: 'checkbox',
      defaultValue: false,
      access: { update: never, create: never },
    },
    { name: 'fromAddress', label: adminLabel('From address', '发件人地址'), type: 'text' },
    { name: 'fromName', label: adminLabel('From name', '发件人名称'), type: 'text' },
  ],
}
