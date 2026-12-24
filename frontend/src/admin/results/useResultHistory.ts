import { useEffect, useRef, useState } from 'react'

import { readHistory, type Correction, type Result } from './api'

/** 作廢結果與更正紀錄的載入狀態；失敗時保留前一次讀到的內容。 */
export type ResultHistoryState = {
  entries: { voided: Result[]; corrections: Correction[] } | null
  /** 每次失敗都是新物件，重試再失敗時畫面才知道要重新揭露。 */
  failure: { manual: boolean } | null
  reload: () => void
}

/**
 * CMV-R16：作廢結果與更正紀錄限專案查核人員以上，讀取條件比目前結果
 * 嚴格，所以獨立載入。與結果綁在一起時，查閱人員的 403 會讓整頁失敗。
 */
export function useResultHistory(
  taskId: string,
  canRead: boolean,
  version: number,
): ResultHistoryState {
  const [entries, setEntries] = useState<ResultHistoryState['entries']>(null)
  const [failure, setFailure] = useState<ResultHistoryState['failure']>(null)
  const [attempt, setAttempt] = useState(0)
  const manualPending = useRef(false)

  useEffect(() => {
    if (!canRead) return
    const manual = manualPending.current
    manualPending.current = false
    let active = true
    void Promise.all([
      readHistory<Result>(`/inspection-tasks/${taskId}/voided-results`),
      readHistory<Correction>(`/inspection-tasks/${taskId}/corrections`),
    ]).then(
      ([voided, corrections]) => {
        if (!active) return
        setEntries({ voided, corrections })
        setFailure(null)
      },
      () => {
        if (active) setFailure({ manual })
      },
    )
    return () => {
      active = false
    }
  }, [taskId, canRead, version, attempt])

  return {
    // 權限在開著頁面時被收回，已讀到的歷史也不再顯示。
    entries: canRead ? entries : null,
    failure: canRead ? failure : null,
    reload: () => {
      manualPending.current = true
      setAttempt((value) => value + 1)
    },
  }
}
