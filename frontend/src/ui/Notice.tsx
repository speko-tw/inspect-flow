import { useRef, type ReactNode } from 'react'

import './Notice.css'
import { useFeedbackReveal } from './useFeedbackReveal'

/**
 * UDS-R18、UDS-R35：成功與提醒只播報；需要修正的錯誤才聚焦，不以計時器隱藏結果。
 * @remarks `warning` 是 v0.8.0 新增的「！」提醒（例：實測超標、停用前的
 * 影響說明）：它不要求使用者立刻修正，所以和 `info` 一樣只播報、不搶焦點。
 */
export function Notice({
  children,
  variant = 'success',
  id,
  autoReveal = true,
  preserveInputFocus = false,
  focusResult = false,
  className,
  requestKey,
  sourceElement,
  'aria-labelledby': labelledBy,
}: {
  children: ReactNode
  variant?: 'success' | 'error' | 'info' | 'warning'
  id?: string
  /** 背景載入可關掉捲動與聚焦；使用者主動操作維持預設。 */
  autoReveal?: boolean
  /** 非同步操作結果仍揭露，但保留正在輸入的焦點。 */
  preserveInputFocus?: boolean
  /** UDS-R18：來源在成功後消失時，讓結果承接焦點；一般成功仍不搶焦點。 */
  focusResult?: boolean
  /** 保留頁面既有的局部版型樣式。 */
  className?: string
  /** 同一文案的新操作識別值；改變時重新揭露結果。 */
  requestKey?: unknown
  /** 精確來源；提交後消失才由成功結果承接焦點。 */
  sourceElement?: HTMLElement | null
  'aria-labelledby'?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  useFeedbackReveal({
    ref: root,
    // 揭露行為只分「需要修正（error）」與其餘；warning 與 info 相同。
    variant: variant === 'warning' ? 'info' : variant,
    autoReveal,
    preserveInputFocus,
    focusResult,
    requestKey,
    sourceElement,
  })
  return (
    <div
      className={`notice notice-${variant}${className ? ` ${className}` : ''}`}
      id={id}
      aria-labelledby={labelledBy}
      ref={root}
      role={variant === 'error' ? 'alert' : 'status'}
      tabIndex={
        variant === 'error' || focusResult || sourceElement ? -1 : undefined
      }
    >
      {children}
    </div>
  )
}
