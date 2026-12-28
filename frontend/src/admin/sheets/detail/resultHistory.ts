import { useEffect, useState } from 'react'

import { listAllPages } from '../../../http'
import type { ResultOut } from '../../../sheets'

/** 完成後的單項更正紀錄（CMV-R11）：只列實際變動的欄位與更正者。 */
export interface CorrectionRow {
  id: string
  target_type: string
  target_id: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  reason: string | null
  corrected_by: { name_zh?: string | null }
  is_original_inspector: boolean
  corrected_at: string
}

/** 作廢的舊結果（CMV-R06）：保留作廢原因與當時的內容。 */
export type VoidedResult = ResultOut

export interface SheetHistory {
  corrections: CorrectionRow[]
  voided: VoidedResult[]
}

export interface HistoryState {
  history: SheetHistory | null
  /** 讀取失敗；每次失敗都是新物件，重試再失敗時畫面才會重新揭露。 */
  failure: { at: number } | null
  reload: () => void
}

/**
 * 更正紀錄與作廢結果限專案查核人員以上（CMV-R16），讀取條件比目前結果
 * 嚴格，所以獨立載入；查閱人員不呼叫，也就不會因 403 讓整頁失敗。
 * `version` 變動（例如剛更正完）時重新讀取。
 */
export function useSheetHistory(
  sheetId: string,
  canRead: boolean,
  version: number,
): HistoryState {
  const [history, setHistory] = useState<SheetHistory | null>(null)
  const [failure, setFailure] = useState<HistoryState['failure']>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!canRead) return
    let active = true
    void Promise.all([
      listAllPages<CorrectionRow>(`/inspection-tasks/${sheetId}/corrections`),
      listAllPages<VoidedResult>(
        `/inspection-tasks/${sheetId}/voided-results`,
      ),
    ]).then(
      ([corrections, voided]) => {
        if (!active) return
        setHistory({ corrections, voided })
        setFailure(null)
      },
      () => {
        if (active) setFailure({ at: Date.now() })
      },
    )
    return () => {
      active = false
    }
  }, [sheetId, canRead, version, attempt])
  return {
    // 權限在開著頁面時被收回，已讀到的歷史也不再顯示。
    history: canRead ? history : null,
    failure: canRead ? failure : null,
    reload: () => setAttempt((n) => n + 1),
  }
}
