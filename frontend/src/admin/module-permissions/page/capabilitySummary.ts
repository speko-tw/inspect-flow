import type { ModulePermission } from '../api'

/**
 * 「可使用功能」摘要文字：載入中、失敗、系統管理者與一般帳號
 * 各有固定說法，一般帳號則列出已開通功能的名稱。
 */
export function capabilitySummaryText({
  loading,
  error,
  ready,
  targetIsAdmin,
  permissions,
  userAccess,
}: {
  loading: boolean
  error: boolean
  ready: boolean
  targetIsAdmin: boolean | undefined
  permissions: ModulePermission[]
  userAccess: string[]
}): string {
  if (loading) return '載入中…'
  if (error) return '目前無法載入'
  if (!ready) return '載入中…'
  if (targetIsAdmin) return '系統管理者可使用全部功能。'
  return (
    permissions
      .filter((item) => userAccess.includes(item.code))
      .map((item) =>
        item.description.replace('模組', '功能').replace(/^使用/, ''),
      )
      .join('、') || '尚未開通功能。'
  )
}
