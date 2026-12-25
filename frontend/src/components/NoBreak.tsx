import { Fragment, type ReactNode } from 'react'

import styles from './shell.module.css'

/**
 * 不可斷行的片段，給日期、編號、版次、n/m、數量加單位（UDS-R42 第 3 條）。
 * @remarks 中文在任何字元之間都可換行，數字與單位若不包起來，窄螢幕會
 * 把「6」與「張」拆到兩行；呼叫端凡是這類值都用它包住。
 */
export function NoBreak({ children }: { children: ReactNode }) {
  return <span className={styles.noBreak}>{children}</span>
}

/** 必須黏在一起的字串：日期、n/m、編號、版次、數量加單位。 */
const TOGETHER =
  /\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|\d{1,3}(?:,\d{3})*\/\d{1,3}(?:,\d{3})*|[A-Z]{2,}[-–]\d{2,}(?:[-–]\d+)*|第\s?\d+\s?次|\d+(?:[.,]\d+)?\s?(?:張|份|項|個|支|台|組|筆|人|天|mm|cm|kg|MPa|kPa|bar|%|m³)/g

/**
 * 把字串裡的日期、n/m、編號、版次與「數字加單位」自動包成不可斷行。
 * 傳入的若不是字串（已經是元素）就原樣回傳；元素內要自己用 `NoBreak`。
 * 狀態句、底部列說明、預覽與危險區說明都經過它，頁面直接傳字串即可。
 */
export function keepTogether(content: ReactNode): ReactNode {
  if (typeof content !== 'string') return content
  const parts: ReactNode[] = []
  let last = 0
  for (const match of content.matchAll(TOGETHER)) {
    if (match.index > last) parts.push(content.slice(last, match.index))
    parts.push(<NoBreak key={match.index}>{match[0]}</NoBreak>)
    last = match.index + match[0].length
  }
  if (parts.length === 0) return content
  if (last < content.length) parts.push(content.slice(last))
  return <Fragment>{parts}</Fragment>
}
