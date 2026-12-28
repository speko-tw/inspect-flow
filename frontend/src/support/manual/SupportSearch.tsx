import { Card } from '../../components'
import { Button } from '../../components'
// 搜尋框與結果（SUP-R09、R23）：支援頁區塊 ②、手冊首頁與 Q&A 清單
// 共用。
//
// 結果標示類型（手冊或 Q&A）並反白命中片段；點進結果時把搜尋詞與
// 搜尋位置放進 `location.state`，文章上方才能「回到搜尋結果」並恢復
// 關鍵字。`/` 聚焦搜尋框、`Esc` 清除。

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'

import { ROUTES } from '../../routes'
import { searchSupportContent } from '../manualIndex'
import Highlight from './Highlight'
import {
  readSearchReturn,
  searchLocationKey,
  stripSearch,
  withSearch,
} from './linkState'

/** 輸入焦點在這些元素內時，`/` 是一般字元，不搶焦點。 */
const TEXT_INPUT_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** 搜尋框、命中結果與無結果提示。 */
export default function SupportSearch() {
  const location = useLocation()
  const here = searchLocationKey(location.pathname)
  const restored = readSearchReturn(location.state)
  const [query, setQuery] = useState(
    restored && restored.to === here ? restored.query : '',
  )
  const input = useRef<HTMLInputElement>(null)
  const trimmed = query.trim()
  const results = useMemo(
    () => (trimmed === '' ? [] : searchSupportContent(trimmed)),
    [trimmed],
  )
  const baseState = stripSearch(location.state)

  // `/` 聚焦搜尋框（SUP-R23）。輸入中不攔截，避免吃掉使用者打的字。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target
      if (target instanceof Element && target.closest(TEXT_INPUT_SELECTOR)) {
        return
      }
      event.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <div className="support-search" role="search">
        <label className="support-sr-only" htmlFor="support-search-input">
          搜尋說明
        </label>
        <input
          autoComplete="off"
          id="support-search-input"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('')
          }}
          placeholder="搜尋，例如：忘記密碼"
          ref={input}
          type="search"
          value={query}
        />
        {query === '' ? (
          <span aria-hidden="true" className="support-search__hint text-note">
            按 <kbd>/</kbd> 搜尋
          </span>
        ) : (
          <Button
            variant="text"
            className="support-search__clear"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
            type="button"
          >
            清除
          </Button>
        )}
      </div>
      <div aria-live="polite" className="support-results">
        {trimmed === '' ? null : results.length > 0 ? (
          <>
            <p className="support-muted text-note">
              找到 {results.length} 筆（Q&amp;A 優先）
            </p>
            <ul className="support-result-list">
              {results.map((result) => (
                <li key={result.path}>
                  <Link
                    className="support-result"
                    state={withSearch(location.state, trimmed, here)}
                    to={result.path}
                  >
                    <Card>
                      <span className="support-tag">
                        {result.kind === 'faq' ? 'Q&A' : '手冊'}
                      </span>
                      <strong>
                        <Highlight query={trimmed} text={result.title} />
                      </strong>
                      <small className="text-note">
                        <Highlight query={trimmed} text={result.snippet} />
                      </small>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            找不到「{trimmed}」。換個說法試試，或直接
            <Link
              state={baseState}
              to={{ hash: '#contact', pathname: ROUTES.support.path }}
            >
              找窗口
            </Link>
            ，或
            <Link
              state={baseState}
              to={{ hash: '#report', pathname: ROUTES.support.path }}
            >
              回報
            </Link>
            。
          </p>
        )}
      </div>
    </>
  )
}
