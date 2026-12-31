import type { Access, CollectionConfig } from 'payload'
import { adminLabel } from '../i18n/admin'

const SANDBOX_EDITOR_EMAIL = 'sandbox-editor@example.test'

// Evaluated at runtime on every request (never cached at module load): outside APP_ENV=test
// every role — including admins — is denied; inside APP_ENV=test only admins and the dedicated
// e2e sandbox account may access this collection.
const sandboxAccess: Access = ({ req }) =>
  process.env.APP_ENV === 'test'
  && (req.user?.role === 'admin' || req.user?.email === SANDBOX_EDITOR_EMAIL)

// A hidden surface where Payload's autosave and the manual save-draft button exist side by side.
// It exists so the e2e suite can hold a save request in flight and compare how the two saving
// paths treat text typed during the flight: both must keep it as "modified" and carry it on the
// next save (HIY-81). It is disabled outside APP_ENV=test and never exposed to regular accounts.
export const AutosaveSandbox: CollectionConfig = {
  slug: 'autosaveSandbox',
  labels: { singular: adminLabel('Autosave Sandbox', '自动保存沙盒'), plural: adminLabel('Autosave Sandboxes', '自动保存沙盒') },
  // Payload 只给当前用户可见的集合注册后台路由：hidden: true 会让编辑页 404，所以改为仅在
  // APP_ENV=test 下对 e2e 沙盒账号可见——非测试环境对全部账号隐藏，且不影响导航断言用例。
  admin: {
    hidden: ({ user }) =>
      process.env.APP_ENV !== 'test'
      || (user as { email?: string } | null)?.email !== SANDBOX_EDITOR_EMAIL,
    components: {
      edit: {
        // Same manual-save semantics as the rest of the admin (HIY-81).
        SaveDraftButton: '/components/admin/SaveDraftKeepingChanges#SaveDraftKeepingChanges',
      },
    },
  },
  // Document locking off: it is the only way to keep this collection out of the shared
  // payload_locked_documents_rels table, whose earlier hand-written migrations rebuild it with
  // a fixed column list; an added column breaks their down path.
  lockDocuments: false,
  versions: { drafts: { autosave: { showSaveDraftButton: true }, localizeStatus: true }, maxPerDoc: 10 },
  access: {
    read: sandboxAccess, readVersions: sandboxAccess,
    create: sandboxAccess, update: sandboxAccess, delete: sandboxAccess,
  },
  fields: [
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text' },
    { name: 'note', label: adminLabel('Note', '备注'), type: 'richText' },
  ],
}
