import type { ReactNode } from 'react'

import styles from './components.module.css'
import { useTruncationTitle } from './useTruncationTitle'

export type BadgeVariant =
  'neutral' | 'success' | 'warning' | 'danger' | 'info'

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
