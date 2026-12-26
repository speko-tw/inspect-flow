import type { ReactNode } from 'react'

import styles from './components.module.css'
import { useTruncationTitle } from './useTruncationTitle'

/** 顯示不代表操作結果的中性靜態標籤（UDS-R05）。 */
export function Tag({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  const ref = useTruncationTitle<HTMLSpanElement>(children)
  return (
    <span
      ref={ref}
      data-audit-single
      className={[styles.tag, styles.neutral, className]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </span>
  )
}
