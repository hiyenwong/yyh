// Admin settings of a field that is no longer edited: no input, no column, no bulk edit. Unlike admin.hidden, this keeps
// the field among the shared fields that publishing one language handles (see sharedFields), so a draft value of it
// cannot reach visitors when the other language is taken down.
export const retiredAdmin = {
  components: { Field: '/components/admin/NoField#NoField' },
  disableListColumn: true, disableBulkEdit: true, disableListFilter: true,
} as const


// For a retired field that links an image: the form still offers to remove the link, and only that.
export const retiredImageAdmin = { ...retiredAdmin, components: { Field: '/components/admin/RetiredImage#RetiredImage' } } as const
