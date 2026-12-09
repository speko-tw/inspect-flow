// 支援頁區塊 ②：自己找答案（SUP-R09）。
//
// 搜尋框與兩張入口卡（操作手冊、常見問題 Q&A）。手冊內容與搜尋索引
// 屬 #971，這裡只依賴 `manualIndex.ts` 的介面：在那之前入口連到
// 「準備中」頁、搜尋永遠沒有結果，並引導去找窗口或回報。

import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'

import { ROUTES } from '../routes'
import { manualPageForRoute, searchSupportContent } from './manualIndex'

/** 輸入焦點在這些元素內時，`/` 是一般字元，不搶焦點。 */
const TEXT_INPUT_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/**
 * 區塊 ②：自己找答案（SUP-R09）。搜尋框、「看這一頁的說明」提示與
 * 手冊／Q&A 入口卡；內容與索引來自 `manualIndex`（#971）。
 * 所有站內連結都沿用目前的 `location.state`，保留來源頁（SUP-R05）。
 */
export default function HelpSection({
  routePattern,
  fromTitle,
  fromLogin,
}: {
  /** 來源頁的路由樣板；直接開啟時是 `null`。 */
  routePattern: string | null
  /** 來源頁的白話名稱，用在「你剛才在…」。 */
  fromTitle: string | null
  /** 來源是登入頁（未登入的人）：提示改成指名的文章。 */
  fromLogin: boolean
}) {
  const location = useLocation()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const results = query.trim() === '' ? [] : searchSupportContent(query.trim())
  const here = routePattern ? manualPageForRoute(routePattern) : null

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
    <section
      aria-labelledby="support-help-heading"
      className="support-block"
      id="help"
      tabIndex={-1}
    >
      <h2 id="support-help-heading">
        <span aria-hidden="true" className="support-num">
          2
        </span>
        自己找答案：操作手冊與 Q&amp;A
      </h2>
      <p className="support-lead">
        不用登入就能看。手冊從基本操作講到每個頁面，Q&amp;A
        用你會講的話找答案。
      </p>
      {here ? (
        <div className="support-banner">
          <span>
            {fromLogin ? '你剛才在登入頁' : `你剛才在「${fromTitle}」頁`}
          </span>
          <Link className="btn" state={location.state} to={here.path}>
            {fromLogin ? `看「${here.title}」` : '看這一頁的說明'}
          </Link>
        </div>
      ) : null}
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
          <span aria-hidden="true" className="support-search__hint">
            按 <kbd>/</kbd> 搜尋
          </span>
        ) : (
          <button
            className="support-search__clear"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
            type="button"
          >
            清除
          </button>
        )}
      </div>
      <div aria-live="polite" className="support-results">
        {query.trim() === '' ? null : results.length > 0 ? (
          <>
            <p className="support-muted">
              找到 {results.length} 筆（Q&amp;A 優先）
            </p>
            <ul className="support-result-list">
              {results.map((result) => (
                <li key={result.path}>
                  <Link
                    className="support-result"
                    state={location.state}
                    to={result.path}
                  >
                    <span className="support-tag">
                      {result.kind === 'faq' ? 'Q&A' : '手冊'}
                    </span>
                    <strong>{result.title}</strong>
                    <small>{result.snippet}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            找不到「{query.trim()}」。換個說法試試，或直接
            <Link
              state={location.state}
              to={{ hash: '#contact', pathname: ROUTES.support.path }}
            >
              找窗口
            </Link>
            ，或
            <Link
              state={location.state}
              to={{ hash: '#report', pathname: ROUTES.support.path }}
            >
              回報
            </Link>
            。
          </p>
        )}
      </div>
      <div className="support-grid">
        <Link
          className="support-entry"
          state={location.state}
          to={ROUTES.supportManual.path}
        >
          <span className="support-tag">手冊</span>
          <strong>操作手冊</strong>
          <small>開始使用、各角色入門、每個頁面怎麼用</small>
        </Link>
        <Link
          className="support-entry"
          state={location.state}
          to={ROUTES.supportFaq.path}
        >
          <span className="support-tag">Q&amp;A</span>
          <strong>常見問題 Q&amp;A</strong>
          <small>登入與密碼、看不到功能、現場任務、手機與回報</small>
        </Link>
      </div>
    </section>
  )
}
