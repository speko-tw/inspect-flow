import { FieldApiError, saveFieldResult } from '../api'
import { revalidateFieldErrors } from '../../ui/fieldErrors'
import { draftFieldErrorResolved } from './draftRevalidation'
import { draftFrom } from './resultDraft'
import type { CompletionActions } from './completionActions'
import type { FailureActions } from './failureActions'
import type { Draft } from './resultTypes'
import type { ResultsDerived } from './useResultsDerived'
import type { ResultsState } from './useResultsState'

/**
 * 逐項作答：開啟檢查項目、改動草稿時同步排除已解決的欄位錯誤、儲存作答。
 * 每次 render 重新建立，閉包取到的是當次 render 的狀態。
 */
export function createAnswerActions(
  s: ResultsState,
  d: ResultsDerived,
  deps: {
    taskId: string
    refresh: () => Promise<void>
    openCompletionCheck: CompletionActions['openCompletionCheck']
    showFieldErrors: FailureActions['showFieldErrors']
    showLatestConflict: FailureActions['showLatestConflict']
  },
) {
  const {
    setScreen,
    selected,
    setSelected,
    answerFromCheck,
    setAnswerFromCheck,
    focusAfterOpenRef,
    draft,
    setDraft,
    setSavedDraft,
    setNotice,
    error,
    setError,
    fieldErrors,
    setFieldErrors,
    setConflictResult,
    setSaving,
    correctionReason,
    skipErrorFocusRef,
  } = s
  const { points, current, correctionReasonRequired } = d
  const {
    taskId,
    refresh,
    openCompletionCheck,
    showFieldErrors,
    showLatestConflict,
  } = deps

  function beginAnswer(index: number, focusPath?: string, fromCheck = false) {
    setAnswerFromCheck(fromCheck)
    setSelected(index)
    const next = draftFrom(points[index]?.result ?? null)
    setDraft(next)
    setSavedDraft(next)
    setFieldErrors({})
    setConflictResult(null)
    setError('')
    focusAfterOpenRef.current = focusPath ?? null
    setScreen('answer')
  }

  function updateDraft(update: (value: Draft) => Draft) {
    const next = update(draft)
    skipErrorFocusRef.current = true
    setDraft(next)
    const nextErrors = revalidateFieldErrors(fieldErrors, (path, code) =>
      draftFieldErrorResolved(path, code, {
        next,
        current,
        correctionReason,
        correctionReasonRequired,
      }),
    )
    setFieldErrors(nextErrors)
    if (
      Object.keys(nextErrors).length === 0 &&
      (error === '請檢查標示的欄位。' ||
        error === '請先選擇查核結果。' ||
        error.startsWith('部分更正已儲存（'))
    ) {
      setError('')
    }
  }

  async function saveAnswer() {
    if (!current) return
    if (!draft.outcome) {
      // CMV-R02：缺少判定時不能送 API，也要同時標出所有必填實測值。
      const missing: Record<string, string> = {
        '/outcome': 'field.required',
      }
      current.fields.forEach((field, index) => {
        if (!(draft.measurements[field.id] ?? '').trim()) {
          missing[`/measurements/${index}/value`] = 'field.required'
        }
      })
      setFieldErrors(missing)
      setError('請檢查標示的欄位。')
      return
    }
    if (draft.outcome === 'NA' && !draft.naKind) {
      setFieldErrors({ '/na_kind': 'field.required' })
      setError('請檢查標示的欄位。')
      return
    }
    setSaving(true)
    setError('')
    setFieldErrors({})
    try {
      const body = {
        outcome: draft.outcome,
        ...(draft.outcome === 'FAIL'
          ? {
              severity: draft.severity || undefined,
              comment: draft.comment,
            }
          : {}),
        ...(draft.outcome === 'NA'
          ? {
              na_kind: draft.naKind as 'NONE' | 'CANNOT_MEASURE',
              na_reason: draft.naReason,
            }
          : {}),
        measurements: current.fields.map((field) => ({
          field_id: field.id,
          value: draft.measurements[field.id] ?? '',
        })),
        ...(current.result
          ? { expected_revision: current.result.revision }
          : {}),
      }
      await saveFieldResult(taskId, current.pointId, body)
      await refresh()
      setNotice('已儲存這個檢查項目。')
      if (answerFromCheck || selected + 1 === points.length) {
        await openCompletionCheck()
      } else {
        beginAnswer(selected + 1, '/outcome')
      }
    } catch (cause) {
      if (
        cause instanceof FieldApiError &&
        cause.status === 409 &&
        cause.code === 'inspection_result.revision_conflict'
      ) {
        await showLatestConflict(current.pointId)
      } else {
        showFieldErrors(cause)
      }
    } finally {
      setSaving(false)
    }
  }

  return { beginAnswer, updateDraft, saveAnswer }
}

/** `createAnswerActions` 的回傳型別。 */
export type AnswerActions = ReturnType<typeof createAnswerActions>
