import { adminMessage } from '../../i18n/admin'

export type Action = 'publish' | 'take-down'

// What was published before a publication stopped, as language names.
export type Progress = { published: string[]; notPublished: string[] }

export function progressNotice(ui: string, { published, notPublished }: Progress): string {
  const [done, left] = [published.join(adminMessage(ui, ' and ', '和')), notPublished.join(adminMessage(ui, ' and ', '和'))]
  return adminMessage(ui, `${done} was published. ${left} was not.`, `${done}已发布，${left}没有发布。`)
}

// Said when the draft is newer than the page. The second sentence is for a page with text that was not saved.
// A publication that stopped half way starts with what was and was not published.
export function changedNotice(ui: string, action: Action, hasUnsaved: boolean, progress?: Progress): string[] {
  const first = action === 'publish'
    ? adminMessage(ui, 'This entry was changed after you opened the page. Reload the page and review the changes before publishing.', '这条内容在你打开页面后有了新的修改。请刷新页面，看过之后再发布。')
    : adminMessage(ui, 'This entry was changed after you opened the page. Reload the page and review the changes before taking it down.', '这条内容在你打开页面后有了新的修改。请刷新页面，看过之后再下线。')
  const lines = hasUnsaved ? [first, adminMessage(ui, 'Reloading discards your unsaved changes. Copy or note them first.', '刷新会丢掉你还没保存的内容，请先复制或记下来。')] : [first]
  return progress ? [progressNotice(ui, progress), ...lines] : lines
}

// Said when a request got no answer: the server may have done what was asked.
export function lostNotice(ui: string, action: Action): string {
  return action === 'publish'
    ? adminMessage(ui, 'The connection was lost, so it is not certain whether this was published. Reload the page to check the status.', '网络中断，不能确定是否已发布。请刷新页面查看状态。')
    : adminMessage(ui, 'The connection was lost, so it is not certain whether this was taken down. Reload the page to check the status.', '网络中断，不能确定是否已下线。请刷新页面查看状态。')
}
