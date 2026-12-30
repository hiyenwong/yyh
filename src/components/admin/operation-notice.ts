export const operationNoticeEvent = 'yyh:operation-notice'
export type OperationNotice = {
  target: string
  kind: 'partial-conflict' | 'error' | 'success'
  detail?: string
}

export function showOperationNotice(notice: OperationNotice): void {
  window.dispatchEvent(new CustomEvent(operationNoticeEvent, { detail: notice }))
}
