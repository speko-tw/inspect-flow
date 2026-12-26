import type { ReactNode } from 'react'

import { keepTogether } from './NoBreak'
import styles from './shell.module.css'

/**
 * 一行狀態句（SHT-R92）：「現在」加「下一步」，放在標題下方。
 *
 * 用於概況、查驗單清單、我的查驗單、逐項填寫、完成前檢視與各管理頁。
 * 兩段各自成塊；窄螢幕塞不下時整段換到下一行，不會把「下一步：」
 * 孤立在行尾。缺資料時呼叫端只傳 `next`，只留可做的動作。
 */
export function StatusLine({
  now,
  next,
}: {
  now?: ReactNode
  next?: ReactNode
}) {
  if (!now && !next) return null
  return (
    <p className={styles.statusLine}>
      {now ? (
        <span className={styles.statusPart}>
          <strong>現在：</strong>
          {keepTogether(now)}
        </span>
      ) : null}
      {next ? (
        <span className={styles.statusPart}>
          <strong>下一步：</strong>
          {keepTogether(next)}
        </span>
      ) : null}
    </p>
  )
}

/**
 * 三句狀態句（SHT-R92）：這是／現在／下一步，只用於單頁與報告頁。
 * 電腦三欄並排，手機上下三段、以細線分隔；用 description list 保留語意。
 */
export function StatusSentences({
  is,
  now,
  next,
}: {
  is: ReactNode
  now: ReactNode
  next: ReactNode
}) {
  return (
    <dl className={styles.statusSentences}>
      <div>
        <dt>這是</dt>
        <dd>{keepTogether(is)}</dd>
      </div>
      <div>
        <dt>現在</dt>
        <dd>{keepTogether(now)}</dd>
      </div>
      <div>
        <dt>下一步</dt>
        <dd>{keepTogether(next)}</dd>
      </div>
    </dl>
  )
}
