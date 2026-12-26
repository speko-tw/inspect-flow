import { useId, type ReactNode } from 'react'

import { keepTogether } from './NoBreak'
import styles from './shell.module.css'

/**
 * 危險區（詳情頁底部）：標題紅色、每項操作一列（一行說明加單一外框紅鈕）。
 *
 * 刪除、作廢放在這裡，不與一般按鈕並排（SHT〈單頁〉）；列內的按鈕請用
 * `Button variant="danger"`（外框紅，UDS-R23），確認動作由 ConfirmBox 處理。
 * 沒有任何列時整區不出現，不顯示做不到的動作。
 */
export function DangerZone({
  title = '弄錯了？',
  description,
  children,
}: {
  title?: string
  /** 標題下的整體說明，例如目前狀態為何不能刪除。 */
  description?: ReactNode
  /** 一或多個 `DangerAction`。 */
  children?: ReactNode
}) {
  const id = useId()
  if (!children && !description) return null
  return (
    <section className={styles.dangerZone} aria-labelledby={id}>
      <h2 id={id} className={styles.dangerTitle}>
        {title}
      </h2>
      {description ? (
        <p className={styles.dangerIntro}>{keepTogether(description)}</p>
      ) : null}
      {children ? <ul className={styles.dangerList}>{children}</ul> : null}
    </section>
  )
}

/** 危險區的一列：左邊說這個操作會怎樣，右邊是唯一的觸發鈕。 */
export function DangerAction({
  description,
  action,
}: {
  description: ReactNode
  action: ReactNode
}) {
  return (
    <li className={styles.dangerRow}>
      <p className={styles.dangerText}>{keepTogether(description)}</p>
      <div className={styles.dangerAction}>{action}</div>
    </li>
  )
}
