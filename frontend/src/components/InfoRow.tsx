import type { ReactNode } from 'react'

import styles from './components.module.css'

/** 以描述清單呈現一組靜態名稱與值（UDS-R05）。 */
export function InfoRow({
  label,
  value,
  className,
  align = 'start',
}: {
  label: ReactNode
  value: ReactNode
  className?: string
  /**
   * `end`：數字靠右的變體——說明文字在左（一般說明色）、數字在右（主文字色、粗體），
   * 一行一筆，手機也不上下堆疊。用在確認框的摘要、清單的小計這類「項目對數字」。
   */
  align?: 'start' | 'end'
}) {
  return (
    <dl className={className}>
      <div
        className={[styles.infoRow, align === 'end' ? styles.infoRowEnd : '']
          .filter(Boolean)
          .join(' ')}
      >
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    </dl>
  )
}
