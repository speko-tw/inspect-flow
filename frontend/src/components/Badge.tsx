import type { ReactNode } from 'react'

import {
  SHEET_STATUS_BADGES,
  overdueLabel,
  type SheetBadgeStatus,
} from '../ui/statusBadge'
import styles from './components.module.css'
import { useTruncationTitle } from './useTruncationTitle'

export type BadgeVariant =
  'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'attention'

/** 顯示帶文字線索的靜態狀態分類（UDS-R05）。 */
export function Badge({
  variant = 'neutral',
  children,
  className,
}: {
  variant?: BadgeVariant
  children: ReactNode
  className?: string
}) {
  const ref = useTruncationTitle<HTMLSpanElement>(children)
  return (
    <span
      ref={ref}
      data-audit-single
      className={[styles.badge, styles[variant], className]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </span>
  )
}

/**
 * 查驗單狀態標籤：文字與顏色只讀 `SHEET_STATUS_BADGES`，頁面不得自己對照。
 * `children` 可接在狀態文字後面（例如進度「3/12」）。
 */
export function SheetStatusBadge({
  status,
  children,
}: {
  status: SheetBadgeStatus
  children?: ReactNode
}) {
  const { label, variant } = SHEET_STATUS_BADGES[status]
  return (
    <Badge variant={variant}>
      {label}
      {children}
    </Badge>
  )
}

/** 逾期是另外一個紅色標籤「逾期 N 天」，與狀態標籤並列（SHT-R84）。 */
export function OverdueBadge({ days }: { days: number }) {
  return (
    <Badge variant={SHEET_STATUS_BADGES.OVERDUE.variant}>
      {overdueLabel(days)}
    </Badge>
  )
}
