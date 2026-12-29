import { RouteMatch } from '../../components/RouteNavigation'
// 把搜尋詞命中的片段反白（SUP-R23）。用 `<RouteMatch>` 元素組出來，原文只當
// 文字節點，不經過 HTML 字串。

import { Fragment, type ReactNode } from 'react'

import { searchTerms } from './search'

/** 反白 `text` 裡出現的搜尋詞（不分大小寫）。 */
export default function Highlight({
  text,
  query,
}: {
  text: string
  query: string
}) {
  const terms = searchTerms(query)
  if (terms.length === 0) return <>{text}</>
  const lower = text.toLowerCase()
  // 標出所有命中區間，再合併重疊的部分。
  const ranges: Array<[number, number]> = []
  for (const term of terms) {
    for (
      let at = lower.indexOf(term);
      at !== -1;
      at = lower.indexOf(term, at + term.length)
    ) {
      ranges.push([at, at + term.length])
    }
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }
  const parts: ReactNode[] = []
  let cursor = 0
  merged.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start))
    parts.push(<RouteMatch key={index}>{text.slice(start, end)}</RouteMatch>)
    cursor = end
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>{part}</Fragment>
      ))}
    </>
  )
}
