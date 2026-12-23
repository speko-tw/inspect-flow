import type { ReactNode } from 'react'

import { Badge } from '../ui/Badge'
import { Notice } from '../ui/Notice'

/** DOM-R94：專案狀態與任務／計畫各自的狀態分開。 */
export type ProjectLifecycleState = 'ACTIVE' | 'CLOSED' | 'ARCHIVED'

/** 列表與詳情共用同一組臺灣用語。 */
export const LIFECYCLE_LABELS = {
  ACTIVE: '進行中',
  CLOSED: '已結案',
  ARCHIVED: '已封存',
} as const

/** 後端因專案結案／封存拒絕寫入的錯誤碼（DOM-R94）。 */
export function projectLockLabel(code: unknown): string | null {
  if (code === 'project.closed') return '專案已結案'
  if (code === 'project.archived') return '專案已封存'
  return null
}

/** 顯示狀態文字，避免只靠顏色辨識。 */
export function ProjectLifecycleBadge({
  state = 'ACTIVE',
}: {
  state?: ProjectLifecycleState
}) {
  return <Badge>{LIFECYCLE_LABELS[state]}</Badge>
}

/** 每個專案／現場入口均說明唯讀範圍與恢復權限。 */
export function ProjectReadonlyNotice({
  state,
  action,
  autoReveal = true,
}: {
  state?: ProjectLifecycleState
  /** 可恢復者看到的捷徑，例如專案概況的「恢復專案」。 */
  action?: ReactNode
  /**
   * 現場頁靠這條說明告知操作為何消失，預設要捲入畫面；專案頁另有
   * 操作結果，須關閉，否則會把下方的結果拉出畫面（UDS-R18）。
   */
  autoReveal?: boolean
}) {
  if (!state || state === 'ACTIVE') return null
  return (
    <Notice
      autoReveal={autoReveal}
      variant="info"
      className="project-readonly-notice"
    >
      {state === 'CLOSED'
        ? '專案已結案，查核資料只能查看，報告仍可處理。'
        : '專案已封存，所有資料只能查看，既有成果仍可下載。'}
      專案經理、跨專案管理者或系統管理員可在專案概況恢復，恢復時需填原因。
      {action}
    </Notice>
  )
}
