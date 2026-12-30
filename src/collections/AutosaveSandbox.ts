import type { CollectionConfig } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { adminLabel } from '../i18n/admin'

// A hidden surface where Payload's autosave and the manual save-draft button exist side by side.
// It exists so the e2e suite can hold a save request in flight and compare how the two saving
// paths treat text typed during the flight: both must keep it as "modified" and carry it on the
// next save (HIY-81). It is not linked from the admin navigation and only authenticated staff
// can read or write it.
export const AutosaveSandbox: CollectionConfig = {
  slug: 'autosaveSandbox',
  labels: { singular: adminLabel('Autosave Sandbox', '自动保存沙盒'), plural: adminLabel('Autosave Sandboxes', '自动保存沙盒') },
  // Payload 只给当前用户可见的集合注册后台路由：hidden: true 会让编辑页 404，所以改为只对
  // e2e 沙盒账号可见——既不进真实用户的导航/仪表盘，也不影响断言导航内容的用例。
  admin: {
    hidden: ({ user }) => (user as { email?: string } | null)?.email !== 'sandbox-editor@example.test',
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
    read: isAuthenticated, readVersions: isAuthenticated,
    create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
  },
  fields: [
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text' },
    { name: 'note', label: adminLabel('Note', '备注'), type: 'richText' },
  ],
}
