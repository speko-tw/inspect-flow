import { useEffect } from 'react'

import {
  fetchFieldResults,
  type FieldResultTable,
  fetchFieldWorkflowPermissions,
  type FieldTaskDetail,
} from '../api'
import { sameDraft } from './resultDraft'
import { resultCopy } from './resultCopy'
import type { ResultsState } from './useResultsState'

/**
 * 結果區的載入與對外同步：回報畫面與未儲存狀態、讀取完成後的權限、
 * 首次載入結果表。effect 的宣告順序就是執行順序，不可與其他 hook 對調。
 * 回傳是否有未儲存的修改。
 */
export function useResultsLifecycle(
  task: FieldTaskDetail,
  s: ResultsState,
  callbacks: {
    tableSource?: (id: string) => Promise<FieldResultTable>
    onScreenChange?: (screen: 'list' | 'work') => void
    onUnsavedChange?: (dirty: boolean) => void
  },
): boolean {
  const {
    screen,
    draft,
    savedDraft,
    editing,
    correctionReason,
    photoCorrectionDirty,
    replacementPhoto,
    completedLocally,
    setCanGenerateReport,
    setCanReadCorrections,
    setCanCorrectResults,
    setTable,
    setLoadError,
    setLoading,
  } = s
  const {
    onScreenChange,
    onUnsavedChange,
    tableSource = fetchFieldResults,
  } = callbacks

  useEffect(() => {
    onScreenChange?.(screen === 'list' ? 'list' : 'work')
  }, [onScreenChange, screen])

  const dirty =
    (screen === 'answer' && !sameDraft(draft, savedDraft)) ||
    (editing &&
      (!sameDraft(draft, savedDraft) ||
        correctionReason !== '' ||
        photoCorrectionDirty ||
        Boolean(replacementPhoto)))
  useEffect(() => {
    onUnsavedChange?.(dirty)
    return () => onUnsavedChange?.(false)
  }, [dirty, onUnsavedChange])

  // deps 裡的 setter 是穩定的 state setter，列出只為滿足 lint，不會讓 effect 多跑。
  useEffect(() => {
    if (!completedLocally && task.status !== 'COMPLETED') {
      return
    }
    let active = true
    fetchFieldWorkflowPermissions(task.project_id)
      .then((summary) => {
        if (active) {
          const codes = summary.viewer_permission_codes ?? []
          setCanGenerateReport(codes.includes('report.generate'))
          setCanReadCorrections(codes.includes('inspection_result.read'))
          setCanCorrectResults(codes.includes('inspection_task.correct'))
        }
      })
      .catch(() => {
        if (active) {
          setCanReadCorrections(false)
          setCanGenerateReport(false)
          setCanCorrectResults(false)
        }
      })
    return () => {
      active = false
    }
  }, [
    completedLocally,
    setCanCorrectResults,
    setCanGenerateReport,
    setCanReadCorrections,
    task.project_id,
    task.status,
  ])

  useEffect(() => {
    let active = true
    tableSource(task.id)
      .then((result) => {
        if (active) setTable(result)
      })
      .catch(() => {
        if (active) {
          setLoadError(resultCopy.loadError)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [setLoadError, setLoading, setTable, tableSource, task.id])

  return dirty
}
