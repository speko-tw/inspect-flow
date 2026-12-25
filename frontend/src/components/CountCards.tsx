import type { CSSProperties } from 'react'
import { Link } from 'react-router'

import styles from './shell.module.css'

/** 計數卡的一格；`count` 為 null 表示還在載入。 */
export interface CountCardItem {
  key: string
  label: string
  count: number | null
  /** `danger` 只在有數量時變紅，0 張不嚇人。 */
  tone?: 'default' | 'danger'
  /** 路由連結；與 `onSelect` 擇一，都沒有就是不可點的純數字。 */
  to?: string
  onSelect?: () => void
}

/**
 * 可點計數卡列（SHT-R84）：一個分格面板，每格是一個入口。
 *
 * 電腦一列排開；手機五張卡排成上二下三，格線不斷開（UDS-R38、
 * component-guidelines〈KPI 分格面板〉）。每格的命中區就是整格（≥ 88px 高）。
 */
export function CountCards({
  label,
  items,
}: {
  /** 清單的可及名稱，例如「專案進度摘要」。 */
  label: string
  items: readonly CountCardItem[]
}) {
  const loading = items.some((item) => item.count === null)
  return (
    <ul
      className={styles.countCards}
      aria-label={label}
      aria-busy={loading || undefined}
      data-count={items.length}
      style={{ '--count-cols': items.length } as CSSProperties}
    >
      {items.map((item) => {
        const danger = item.tone === 'danger' && (item.count ?? 0) > 0
        const body = (
          <>
            <span className={styles.countTop}>
              <span
                className={[
                  styles.countValue,
                  danger ? styles.countDanger : '',
                  item.to || item.onSelect ? styles.countLinked : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {item.count === null ? (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="visually-hidden">載入中</span>
                  </>
                ) : (
                  item.count.toLocaleString('en-US')
                )}
              </span>
              {item.to || item.onSelect ? (
                <span className={styles.countChevron} aria-hidden="true">
                  ›
                </span>
              ) : null}
            </span>
            <span className={styles.countLabel}>{item.label}</span>
          </>
        )
        return (
          <li key={item.key} className={styles.countCell}>
            {item.to ? (
              <Link to={item.to} className={styles.countLink}>
                {body}
              </Link>
            ) : item.onSelect ? (
              <button
                type="button"
                className={styles.countLink}
                onClick={item.onSelect}
              >
                {body}
              </button>
            ) : (
              <div className={styles.countLink} data-static>
                {body}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
