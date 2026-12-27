import {
  FieldApiError,
  fetchFieldResults,
  type FieldResultTable,
} from '../api'
import { HttpError } from '../../http'
import { revealElement } from '../../ui/reveal'
import { findFirstErrorField } from './errorFocus'
import { lockedMessage, resultCopy } from './resultCopy'
import type { ResultsDerived } from './useResultsDerived'
import type { ResultsState } from './useResultsState'

/**
 * 儲存失敗與衝突的處理：把伺服器錯誤對應到欄位並對焦，
 * 版本衝突時讀回最新內容供使用者比對。每次 render 重新建立，
 * 閉包取到的是當次 render 的狀態。
 */
export function createFailureActions(
  s: ResultsState,
  d: ResultsDerived,
  deps: {
    taskId: string
    tableSource?: (id: string) => Promise<FieldResultTable>
  },
) {
  const { setTable, setError, setFieldErrors, setConflictResult } = s
  const { current, changedFields } = d
  const { taskId, tableSource = fetchFieldResults } = deps

  function showFieldErrors(
    cause: unknown,
    failureContext: 'result' | { captionPhotoId: string } | null = null,
  ) {
    const locked = lockedMessage(cause)
    if (locked) {
      setError(locked)
      return
    }
    if (
      cause instanceof FieldApiError &&
      cause.code === 'inspection_result.correction_unchanged'
    ) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    if (cause instanceof HttpError && cause.fields?.length) {
      const mapped: Record<string, string> = {}
      for (const item of cause.fields) {
        // 身分種類錯誤與選人是同一個欄位，畫面只有一個選單。
        let path =
          item.path === '/actual_inspector_identity_type'
            ? '/actual_inspector_project_member_id'
            : item.path
        if (failureContext === 'result') {
          const measurement = path.match(/^\/measurements\/(\d+)\/value$/)
          if (measurement) {
            const submittedField = changedFields[Number(measurement[1])]
            const uiIndex = submittedField
              ? current?.fields.findIndex(
                  (field) => field.id === submittedField.id,
                )
              : -1
            if (uiIndex != null && uiIndex >= 0) {
              path = `/measurements/${uiIndex}/value`
            }
          }
        } else if (failureContext && path.startsWith('/caption')) {
          path = `/photos/${failureContext.captionPhotoId}/caption`
        }
        mapped[path] = item.code
      }
      setFieldErrors(mapped)
      const target = findFirstErrorField(Object.keys(mapped))
      revealElement(target)
      target?.focus({ preventScroll: true })
      setError('請檢查標示的欄位。')
    } else {
      setError(
        cause instanceof FieldApiError && cause.status === 409
          ? resultCopy.conflictError
          : resultCopy.saveError,
      )
    }
  }

  async function showLatestConflict(pointId: string) {
    setConflictResult(null)
    try {
      const latest = await tableSource(taskId)
      const latestPoint = latest.items
        .flatMap((item) => item.points)
        .find((point) => point.point_id === pointId)
      setTable(latest)
      if (!latestPoint?.result) {
        setError('無法讀取最新內容；你的輸入仍保留。')
        return
      }
      setConflictResult(latestPoint.result)
      setError('這個檢查項目已被其他人修改；你的輸入仍保留。')
    } catch {
      setError('無法讀取最新內容；你的輸入仍保留。')
    }
  }

  return { showFieldErrors, showLatestConflict }
}

/** `createFailureActions` 的回傳型別。 */
export type FailureActions = ReturnType<typeof createFailureActions>
