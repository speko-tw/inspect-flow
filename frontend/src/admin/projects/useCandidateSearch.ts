import { useEffect, useState } from 'react'

import { managementErrorMessage } from '../api'
import type { CandidatePage, MemberCandidate } from './api'
import { CANDIDATE_PAGE_SIZE } from './candidatePageSize'

/** 候選人搜尋至少要輸入的字數（intents 07、ADM-R34）。 */
const CANDIDATE_MIN_QUERY = 2

/** 結果被截成第一頁時的提示（一頁人數見 `CANDIDATE_PAGE_SIZE`）。 */
export const CANDIDATE_TRUNCATED_HINT = `只列出前 ${CANDIDATE_PAGE_SIZE} 位，請輸入更多字縮小範圍。`

/** 輸入停下多久才查詢，避免每個按鍵都打一次 API。 */
const SEARCH_DELAY_MS = 300

export type CandidateSearchStatus = 'idle' | 'loading' | 'ready' | 'failed'

type SearchResult = {
  keyword: string
  attempt: number
  items: MemberCandidate[]
  hasMore: boolean
  error: string | null
}

/**
 * 伺服器端候選人搜尋：輸入至少 2 個字才查，一次最多 20 筆；不再把整份
 * 人員清單抓回前端（intents 07、ADM-R34）。`search` 要是穩定的函式
 * （用 `useCallback` 包起來）。
 */
export function useCandidateSearch(
  search: (query: string) => Promise<CandidatePage>,
) {
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<SearchResult | null>(null)
  const keyword = query.trim()
  const tooShort = keyword.length < CANDIDATE_MIN_QUERY

  useEffect(() => {
    if (tooShort) return
    let active = true
    const timer = window.setTimeout(() => {
      search(keyword)
        .then((page) => {
          if (active)
            setResult({
              keyword,
              attempt,
              items: page.items,
              hasMore: page.hasMore,
              error: null,
            })
        })
        .catch((caught: unknown) => {
          if (active)
            setResult({
              keyword,
              attempt,
              items: [],
              hasMore: false,
              error: managementErrorMessage(caught),
            })
        })
    }, SEARCH_DELAY_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [keyword, attempt, tooShort, search])

  // 結果屬於另一個關鍵字（或還在重試）就視為搜尋中，不顯示過期的清單。
  const current =
    !tooShort &&
    result !== null &&
    result.keyword === keyword &&
    result.attempt === attempt
      ? result
      : null
  const status: CandidateSearchStatus = tooShort
    ? 'idle'
    : current === null
      ? 'loading'
      : current.error !== null
        ? 'failed'
        : 'ready'
  return {
    query,
    setQuery,
    candidates: current?.items ?? [],
    /** 還有沒列出的人，要提示使用者輸入更多字縮小範圍。 */
    hasMore: current?.hasMore ?? false,
    status,
    message: current?.error ?? '',
    retry: () => setAttempt((count) => count + 1),
    tooShort,
  }
}
